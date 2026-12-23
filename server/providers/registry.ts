import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { canonicalizeUrl } from '../retrieval'
import {
  findUnsupportedOption,
  type NormalizedResult,
  type ProviderCheckResult,
  type ProviderConfig,
  type ProviderDescription,
  type ProviderFailure,
  type ProviderOutcome,
  type ProviderSuccess,
  type SearchProvider,
  type SearchRequest,
  type UsageEstimate,
} from './contract'
import {
  loadProviderStore,
  recordProviderUsage,
  saveProviderStore,
  searchProvidersPath,
  updateProviderConfig,
  type ProviderConfigPatch,
  type ProviderStoreData,
} from './store'

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((r) => setTimeout(r, ms))
  if (signal.aborted) return Promise.reject(new Error('Aborted'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      reject(new Error('Aborted'))
    }
    signal.addEventListener('abort', onAbort)
  })
}

function checkSearxngSettingsStartup(): void {
  try {
    const candidatePaths = ['searxng/settings.yml', resolve(process.cwd(), 'searxng/settings.yml')]
    for (const p of candidatePaths) {
      if (existsSync(p)) {
        const content = readFileSync(p, 'utf8')
        if (/keep_only:[\s\S]*?-\s*braveapi\b/.test(content)) {
          console.warn(
            '[KeepIndex] Warning: searxng/settings.yml keep_only contains braveapi, which may cause duplicate paid fan-out.'
          )
        }
        break
      }
    }
  } catch {
    // Intentionally ignore file access failures on startup.
  }
}

class LruCache<K, V> {
  private map = new Map<K, { value: V; expiresAt: number }>()

  constructor(private readonly maxEntries = 200) {}

  get(key: K, now: number): V | undefined {
    const entry = this.map.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= now) {
      this.map.delete(key)
      return undefined
    }
    this.map.delete(key)
    this.map.set(key, entry)
    return entry.value
  }

  set(key: K, value: V, expiresAt: number): void {
    if (this.map.has(key)) {
      this.map.delete(key)
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value
      if (oldestKey !== undefined) this.map.delete(oldestKey)
    }
    this.map.set(key, { value, expiresAt })
  }

  clear(): void {
    this.map.clear()
  }
}

function cacheKeyForRequest(request: SearchRequest): string {
  const { signal: _s, deadlineMs: _d, purpose: _p, ...rest } = request
  const sortedKeys = Object.keys(rest).sort()
  const sortedObj: Record<string, unknown> = {}
  for (const k of sortedKeys) {
    sortedObj[k] = (rest as Record<string, unknown>)[k]
  }
  return JSON.stringify(sortedObj)
}

export type RegistryContext = {
  fetch: typeof fetch
  now: () => number
  log: (message: string) => void
}

export type RegistryOptions = {
  storePath?: string
  maxRetries?: number
  retryBaseMs?: number
  circuitCooldownMs?: number
  cacheTtlMs?: number
  maxCacheEntries?: number
  concurrencyLimit?: number
  /** Bound on one connection check, so a never-answering host cannot hang it. */
  checkTimeoutMs?: number
}

export type ProviderPlan = SearchProvider[] & {
  providers: SearchProvider[]
  skipped: Array<{ providerId: string; reason: string }>
}

export class SearchProviderRegistry {
  private readonly adapters = new Map<string, SearchProvider>()
  private store: ProviderStoreData
  private readonly context: RegistryContext
  private readonly storePath?: string
  private readonly maxRetries: number
  private readonly retryBaseMs: number
  private readonly circuitCooldownMs: number
  private readonly cacheTtlMs: number
  private readonly concurrencyLimit: number
  private readonly checkTimeoutMs: number
  private readonly cache: LruCache<string, ProviderSuccess>
  private persistTimer: ReturnType<typeof setTimeout> | null = null

  private readonly circuitState = new Map<
    string,
    { consecutiveFailures: number; openUntil: number | null; halfOpen: boolean }
  >()
  private readonly lastChecks = new Map<string, ProviderCheckResult & { at: number }>()

  constructor(
    adapters: SearchProvider[],
    store?: ProviderStoreData,
    context?: RegistryContext,
    options?: RegistryOptions
  ) {
    for (const adapter of adapters) {
      this.adapters.set(adapter.identity.id, adapter)
    }

    this.storePath = options?.storePath ?? (store ? undefined : searchProvidersPath())
    this.store = store ?? loadProviderStore(this.storePath)
    this.context = context ?? {
      fetch: (input, init) => globalThis.fetch(input, init),
      now: () => Date.now(),
      log: (msg) => console.log(`[SearchRegistry] ${msg}`),
    }

    const envRetries = Number.parseInt(process.env.KEEPINDEX_SEARCH_MAX_RETRIES || '', 10)
    this.maxRetries = options?.maxRetries ?? (Number.isFinite(envRetries) ? Math.max(0, envRetries) : 2)
    this.retryBaseMs = options?.retryBaseMs ?? 350
    this.circuitCooldownMs = options?.circuitCooldownMs ?? 60_000
    this.cacheTtlMs = options?.cacheTtlMs ?? 10 * 60_000
    this.concurrencyLimit = options?.concurrencyLimit ?? 2
    this.checkTimeoutMs = options?.checkTimeoutMs ?? 5_000
    this.cache = new LruCache(options?.maxCacheEntries ?? 200)

    checkSearxngSettingsStartup()
  }

  register(provider: SearchProvider): void {
    this.adapters.set(provider.identity.id, provider)
  }

  getStore(): ProviderStoreData {
    return this.store
  }

  getProviderConfig(provider: SearchProvider): ProviderConfig {
    const saved = this.store.providers[provider.identity.id]
    if (!saved) return provider.defaultConfig()
    return {
      enabled: saved.enabled,
      priority: saved.priority,
      settings: { ...provider.defaultConfig().settings, ...saved.settings },
      secrets: { ...saved.secrets },
      budgets: { ...saved.budgets },
    }
  }

  private hasMissingRequiredSecrets(provider: SearchProvider, config: ProviderConfig): boolean {
    for (const field of provider.configFields) {
      if (field.kind === 'secret' && field.required) {
        const val = config.secrets[field.key]
        if (!val || !val.trim()) return true
      }
    }
    return false
  }

  private isBudgetExhausted(
    providerId: string,
    config: ProviderConfig,
    estimate: UsageEstimate
  ): boolean {
    const usage = this.store.usage[providerId]
    if (!usage) return false

    const now = this.context.now()
    const today = new Date(now).toISOString().slice(0, 10)
    const thisMonth = new Date(now).toISOString().slice(0, 7)

    const dayRequests = usage.day === today ? usage.dayRequests : 0
    const monthCost = usage.month === thisMonth ? usage.monthCostUsd : 0

    if (
      config.budgets.requestsPerDay !== null &&
      dayRequests + estimate.requests > config.budgets.requestsPerDay
    ) {
      return true
    }

    const estimatedAmount = estimate.estimatedCost?.amount ?? 0
    if (
      config.budgets.monthlySpendUsd !== null &&
      monthCost + estimatedAmount > config.budgets.monthlySpendUsd
    ) {
      return true
    }

    return false
  }

  describe(): ProviderDescription[] {
    const now = this.context.now()
    const today = new Date(now).toISOString().slice(0, 10)
    const thisMonth = new Date(now).toISOString().slice(0, 7)
    const descriptions: ProviderDescription[] = []

    for (const provider of this.adapters.values()) {
      const config = this.getProviderConfig(provider)
      const hasSecrets: Record<string, boolean> = {}

      for (const field of provider.configFields) {
        if (field.kind === 'secret') {
          hasSecrets[field.key] = Boolean(config.secrets[field.key]?.trim())
        }
      }

      for (const key of Object.keys(config.secrets)) {
        if (hasSecrets[key] === undefined) {
          hasSecrets[key] = Boolean(config.secrets[key]?.trim())
        }
      }

      const cb = this.circuitState.get(provider.identity.id)
      const isCircuitOpen = Boolean(cb?.openUntil && now < cb.openUntil)
      const isMissingSecrets = this.hasMissingRequiredSecrets(provider, config)
      const dummyEstimate = provider.estimateUsage(
        { query: '', category: 'general', count: 10, purpose: 'discovery', deadlineMs: 1000 },
        config
      )
      const isBudgetOver = this.isBudgetExhausted(provider.identity.id, config, dummyEstimate)

      let state: ProviderDescription['status']['state'] = 'ready'
      let detail = 'Ready'

      if (!config.enabled) {
        state = 'disabled'
        detail = 'Provider disabled in configuration'
      } else if (isCircuitOpen) {
        state = 'circuit-open'
        detail = `Circuit open until ${new Date(cb!.openUntil!).toISOString()}`
      } else if (isMissingSecrets) {
        state = 'needs-credentials'
        detail = 'Missing required secret credentials'
      } else if (isBudgetOver) {
        state = 'budget-exceeded'
        detail = 'Usage exceeds configured local budget'
      }

      const lastCheck = this.lastChecks.get(provider.identity.id) ?? null
      const usageSnapshot = this.store.usage[provider.identity.id]

      descriptions.push({
        identity: provider.identity,
        capabilities: provider.capabilities,
        configFields: provider.configFields,
        config: {
          enabled: config.enabled,
          priority: config.priority,
          settings: config.settings,
          budgets: config.budgets,
          hasSecrets,
        },
        status: {
          state,
          detail,
          lastCheck,
          circuitOpenUntil: isCircuitOpen ? cb!.openUntil : null,
        },
        usage: {
          today: {
            requests: usageSnapshot?.day === today ? usageSnapshot.dayRequests : 0,
            units: usageSnapshot?.day === today ? usageSnapshot.dayUnits : 0,
            estimatedCostUsd: usageSnapshot?.day === today ? usageSnapshot.dayCostUsd : 0,
          },
          month: {
            requests: usageSnapshot?.month === thisMonth ? usageSnapshot.monthRequests : 0,
            units: usageSnapshot?.month === thisMonth ? usageSnapshot.monthUnits : 0,
            estimatedCostUsd: usageSnapshot?.month === thisMonth ? usageSnapshot.monthCostUsd : 0,
          },
          accountingNote: 'Local counters only; the vendor authoritative invoice governs billing.',
        },
      })
    }

    return descriptions.sort((a, b) => a.config.priority - b.config.priority)
  }

  plan(request: SearchRequest): ProviderPlan {
    const candidates: SearchProvider[] = []
    const skipped: Array<{ providerId: string; reason: string }> = []
    const now = this.context.now()

    for (const provider of this.adapters.values()) {
      const config = this.getProviderConfig(provider)

      if (!config.enabled) {
        skipped.push({ providerId: provider.identity.id, reason: 'disabled' })
        continue
      }

      const cb = this.circuitState.get(provider.identity.id)
      if (cb?.openUntil && now < cb.openUntil) {
        skipped.push({ providerId: provider.identity.id, reason: 'circuit-open' })
        continue
      }

      const estimate = provider.estimateUsage(request, config)
      if (this.isBudgetExhausted(provider.identity.id, config, estimate)) {
        skipped.push({ providerId: provider.identity.id, reason: 'budget-exceeded' })
        continue
      }

      const unsupported = findUnsupportedOption(request, provider.capabilities)
      if (unsupported) {
        skipped.push({ providerId: provider.identity.id, reason: `unsupported-option: ${unsupported}` })
        continue
      }

      candidates.push(provider)
    }

    candidates.sort((a, b) => {
      const pA = this.getProviderConfig(a).priority
      const pB = this.getProviderConfig(b).priority
      return pA - pB
    })

    const result = candidates as ProviderPlan
    result.providers = candidates
    result.skipped = skipped
    return result
  }

  async check(providerId: string): Promise<ProviderCheckResult> {
    const provider = this.adapters.get(providerId)
    if (!provider) {
      return {
        ok: false,
        kind: 'unavailable',
        detail: `Provider ${providerId} not found`,
        latencyMs: 0,
      }
    }
    const config = this.getProviderConfig(provider)
    const startedAt = this.context.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = await Promise.race([
      Promise.resolve().then(() => provider.check(config, this.context)),
      new Promise<ProviderCheckResult>((resolve) => {
        timer = setTimeout(() => resolve({
          ok: false,
          kind: 'timeout',
          detail: `${provider.identity.label || provider.identity.id} did not answer within ${Math.round(this.checkTimeoutMs / 1000)}s`,
          latencyMs: this.context.now() - startedAt,
        }), this.checkTimeoutMs)
      }),
    ]).finally(() => clearTimeout(timer))
    this.lastChecks.set(providerId, { ...result, at: this.context.now() })
    return result
  }

  updateConfig(id: string, patch: ProviderConfigPatch): ProviderDescription {
    const provider = this.adapters.get(id)
    if (!provider) throw new Error(`Unknown provider: ${id}`)
    // A first PATCH must start from the effective adapter/environment defaults.
    // Otherwise toggling enabled writes an empty settings object and loses the
    // Docker SearXNG URL (and other providers' configured defaults).
    const base = this.store.providers[id] ? this.store : {
      ...this.store, providers: { ...this.store.providers, [id]: provider.defaultConfig() },
    }
    this.store = updateProviderConfig(id, patch, this.storePath, base)
    this.circuitState.delete(id)
    this.cache.clear()
    return this.describe().find((p) => p.identity.id === id)!
  }

  private getCircuitBreaker(providerId: string) {
    let cb = this.circuitState.get(providerId)
    if (!cb) {
      cb = { consecutiveFailures: 0, openUntil: null, halfOpen: false }
      this.circuitState.set(providerId, cb)
    }
    return cb
  }

  private scheduleStoreSave(): void {
    if (!this.storePath || this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.flushStore()
    }, 2000)
  }

  flushStore(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    if (this.storePath) {
      saveProviderStore(this.store, this.storePath)
    }
  }

  clearCache(): void {
    this.cache.clear()
  }

  resetCircuitBreakers(): void {
    this.circuitState.clear()
  }

  resetUsage(): void {
    this.store.usage = {}
  }

  async search(
    request: SearchRequest,
    options?: { providerIds?: string[]; allowBillable?: boolean }
  ): Promise<{ outcomes: ProviderOutcome[]; results: NormalizedResult[] }> {
    // One clock for the whole request: a provider waiting for a concurrency
    // slot spends the same budget as the ones already running.
    const requestDeadlineAt = this.context.now() + request.deadlineMs
    // A timer can fire just before the clock reads the deadline, so remember that
    // it fired: nothing may start after it, however much budget the clock shows.
    let requestExpired = false
    const plan = this.plan(request)
    let candidates = plan.providers

    if (options?.providerIds && options.providerIds.length > 0) {
      const allowed = new Set(options.providerIds)
      candidates = candidates.filter((p) => allowed.has(p.identity.id))
    }

    // Billable guard: never call billable or free-quota providers unless explicitly allowed
    const allowBillable = options?.allowBillable === true
    const explicitIds = new Set(options?.providerIds ?? [])

    candidates = candidates.filter((provider) => {
      const isBillable =
        provider.identity.origin === 'billable' || provider.identity.origin === 'free-quota'
      if (!isBillable) return true
      return allowBillable || explicitIds.has(provider.identity.id)
    })

    if (candidates.length === 0) {
      const skippedFailures: ProviderFailure[] = plan.skipped.map((s) => ({
        ok: false,
        provider: s.providerId,
        kind: s.reason.startsWith('unsupported-option')
          ? 'unsupported-option'
          : s.reason === 'budget-exceeded'
            ? 'budget-exceeded'
            : s.reason === 'circuit-open'
              ? 'circuit-open'
              : 'unavailable',
        retryable: false,
        retryAfterMs: null,
        status: null,
        detail: `Provider skipped: ${s.reason}`,
        attempts: 0,
        latencyMs: 0,
      }))
      return { outcomes: skippedFailures, results: [] }
    }

    // Duplicate paid fan-out guard: when Brave is enabled, SearXNG engines list must exclude brave/braveapi
    const isBraveEnabled = Array.from(this.adapters.values()).some((p) => {
      return p.identity.vendor === 'brave' && this.getProviderConfig(p).enabled
    })

    const outcomes: ProviderOutcome[] = []

    // Execute with bounded concurrency of 2 across providers
    const executeProvider = async (provider: SearchProvider): Promise<ProviderOutcome> => {
      let providerRequest = request
      if (isBraveEnabled && (provider.identity.vendor === 'searxng' || provider.identity.id === 'searxng')) {
        if (providerRequest.engines && providerRequest.engines.length > 0) {
          providerRequest = {
            ...providerRequest,
            engines: providerRequest.engines.filter(
              (e) => e.toLowerCase() !== 'brave' && e.toLowerCase() !== 'braveapi'
            ),
          }
        }
      }

      const config = this.getProviderConfig(provider)

      // 1. In-memory LRU Cache Check
      const cacheKey = `${provider.identity.id}:${this.store.revision}:${cacheKeyForRequest(providerRequest)}`
      if (providerRequest.purpose !== 'connection-check') {
        const cached = this.cache.get(cacheKey, this.context.now())
        if (cached) {
          return {
            ...cached,
            cache: 'hit',
            latencyMs: 0,
          }
        }
      }

      // 2. Budget Check before sending
      const estimate = provider.estimateUsage(providerRequest, config)
      if (this.isBudgetExhausted(provider.identity.id, config, estimate)) {
        return {
          ok: false,
          provider: provider.identity.id,
          kind: 'budget-exceeded',
          retryable: false,
          retryAfterMs: null,
          status: null,
          detail: `Local budget exceeded for ${provider.identity.id}`,
          attempts: 0,
          latencyMs: 0,
        }
      }

      // 3. Circuit breaker check
      const cb = this.getCircuitBreaker(provider.identity.id)
      const now = this.context.now()
      if (cb.openUntil && now < cb.openUntil) {
        return {
          ok: false,
          provider: provider.identity.id,
          kind: 'circuit-open',
          retryable: false,
          retryAfterMs: null,
          status: null,
          detail: `Circuit open for ${provider.identity.id} until ${new Date(cb.openUntil).toISOString()}`,
          attempts: 0,
          latencyMs: 0,
        }
      }

      const overallStart = this.context.now()
      let totalAttempts = 0
      let lastOutcome: ProviderOutcome | null = null
      let lastAttemptBudgetMs = 0

      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        const attemptStart = this.context.now()
        const remainingMs = requestDeadlineAt - attemptStart
        if (requestExpired || remainingMs <= 0) break
        if (providerRequest.signal?.aborted) {
          // A caller abort before this attempt dispatches nothing: no usage, no breaker change.
          return {
            ok: false,
            provider: provider.identity.id,
            kind: 'aborted',
            retryable: false,
            retryAfterMs: null,
            status: null,
            detail: 'request aborted',
            attempts: totalAttempts,
            latencyMs: this.context.now() - overallStart,
          }
        }
        totalAttempts++
        lastAttemptBudgetMs = remainingMs

        // Record usage on every attempt
        recordProviderUsage(this.store, provider.identity.id, estimate, attemptStart)
        this.scheduleStoreSave()

        // A provider that never answers (a blackholed host leaves the connect in
        // SYN-SENT) must not outlive the request deadline: each attempt gets the
        // remaining budget on its signal, not only between attempts.
        const deadline = new AbortController()
        const deadlineTimer = setTimeout(() => {
          requestExpired = true
          deadline.abort(new DOMException('deadline', 'TimeoutError'))
        }, remainingMs)
        const attemptSignal = providerRequest.signal
          ? AbortSignal.any([providerRequest.signal, deadline.signal])
          : deadline.signal
        // The deadline settles the attempt even when an adapter ignores its
        // signal or rejects on cancellation.
        let release!: () => void
        const abortedAttempt = new Promise<undefined>((resolve) => { release = () => resolve(undefined) })
        if (attemptSignal.aborted) release()
        else attemptSignal.addEventListener('abort', release, { once: true })
        const settled = await Promise.race([
          Promise.resolve().then(() => provider.search({ ...providerRequest, signal: attemptSignal }, config, this.context)).catch(() => null),
          abortedAttempt,
        ])
        clearTimeout(deadlineTimer)
        attemptSignal.removeEventListener('abort', release)
        // AbortSignal.any keeps the first source's reason, so the combined
        // signal says whether the deadline fired before a caller abort.
        const timedOut = deadline.signal.aborted && attemptSignal.reason === deadline.signal.reason
        const label = provider.identity.label || provider.identity.id
        // Results that arrived are kept; every other ending is classified once.
        const outcome: ProviderOutcome = settled && (settled.ok || !timedOut) ? settled : {
          ok: false,
          provider: provider.identity.id,
          kind: timedOut ? 'timeout' : attemptSignal.aborted ? 'aborted' : 'unavailable',
          retryable: !attemptSignal.aborted,
          retryAfterMs: null,
          status: null,
          detail: timedOut
            ? `${label} did not answer within ${Math.round(providerRequest.deadlineMs / 1000)}s`
            : attemptSignal.aborted ? 'request aborted' : `${label} failed`,
          attempts: 1,
          latencyMs: this.context.now() - attemptStart,
        }
        lastOutcome = outcome

        if (outcome.ok) {
          cb.consecutiveFailures = 0
          cb.openUntil = null
          cb.halfOpen = false

          const successOutcome: ProviderSuccess = {
            ...outcome,
            attempts: totalAttempts,
            latencyMs: this.context.now() - overallStart,
          }

          if (
            providerRequest.purpose !== 'connection-check' &&
            !outcome.partial &&
            outcome.results.length > 0
          ) {
            this.cache.set(cacheKey, successOutcome, this.context.now() + this.cacheTtlMs)
          }

          return successOutcome
        }

        if (!outcome.retryable || attempt >= this.maxRetries) {
          break
        }

        const retryAfterMs = outcome.retryAfterMs ?? Math.min(5000, this.retryBaseMs * 2 ** attempt)
        if (this.context.now() + retryAfterMs >= requestDeadlineAt) {
          break
        }

        try {
          await delayWithSignal(retryAfterMs, providerRequest.signal)
        } catch {
          break
        }
      }

      if (lastOutcome && !lastOutcome.ok) {
        // An attempt the shared request clock cut to under half the deadline says
        // nothing fair about the provider's health: keep the count.
        const cutShort = lastOutcome.kind === 'timeout' && lastAttemptBudgetMs < providerRequest.deadlineMs / 2
        // A timeout is the signature of an unreachable host (a blackholed connect
        // never refuses), so it trips the breaker like a refused connection.
        if (cutShort) {
          // Neither reset nor increment.
        } else if (lastOutcome.kind === 'throttled' || lastOutcome.kind === 'unavailable' || lastOutcome.kind === 'timeout') {
          cb.consecutiveFailures++
          if (cb.consecutiveFailures >= 3) {
            cb.openUntil = this.context.now() + this.circuitCooldownMs
            cb.halfOpen = false
          }
        } else if (lastOutcome.kind !== 'aborted') {
          // A caller cancelling says nothing about the provider: keep the count.
          cb.consecutiveFailures = 0
        }

        return {
          ...lastOutcome,
          attempts: totalAttempts,
          latencyMs: this.context.now() - overallStart,
        }
      }

      return {
        ok: false,
        provider: provider.identity.id,
        kind: 'timeout',
        retryable: false,
        retryAfterMs: null,
        status: null,
        // Never called (or no time left for a retry): no usage, no breaker change.
        detail: totalAttempts === 0
          ? `${provider.identity.label || provider.identity.id} was not started before the request deadline`
          : `Request deadline exceeded for ${provider.identity.id}`,
        attempts: totalAttempts,
        latencyMs: this.context.now() - overallStart,
      }
    }

    // Concurrency limiter with limit of 2
    const resultsArray: ProviderOutcome[] = new Array(candidates.length)
    let nextIndex = 0
    const worker = async () => {
      while (nextIndex < candidates.length) {
        const idx = nextIndex++
        resultsArray[idx] = await executeProvider(candidates[idx])
      }
    }

    const workerCount = Math.min(this.concurrencyLimit, candidates.length)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    outcomes.push(...resultsArray)

    // Merge and deduplicate results by canonical URL across outcomes
    const seenUrls = new Map<string, NormalizedResult>()
    for (const outcome of outcomes) {
      if (outcome.ok) {
        for (const res of outcome.results) {
          const canonical = canonicalizeUrl(res.url)
          const existing = seenUrls.get(canonical)
          if (existing) {
            existing.engines = Array.from(new Set([...existing.engines, ...res.engines]))
            if (res.snippet.length > existing.snippet.length) {
              existing.snippet = res.snippet
            }
            if (!existing.publishedDate && res.publishedDate) {
              existing.publishedDate = res.publishedDate
              existing.dateConfidence = res.dateConfidence
            }
            if (res.score !== null && (existing.score === null || res.score > existing.score)) {
              existing.score = res.score
            }
          } else {
            seenUrls.set(canonical, { ...res })
          }
        }
      }
    }

    return {
      outcomes,
      results: Array.from(seenUrls.values()),
    }
  }
}
