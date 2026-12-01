import { canonicalizeUrl } from '../retrieval'
import {
  findUnsupportedOption,
  unsupportedOption,
  type DateConfidence,
  type NormalizedResult,
  type ProviderCapabilities,
  type ProviderCheckResult,
  type ProviderConfig,
  type ProviderConfigField,
  type ProviderFailureKind,
  type ProviderIdentity,
  type ProviderOutcome,
  type SearchProvider,
  type SearchRequest,
  type UsageEstimate,
} from './contract'

function isSafeHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class SearxngSearchProvider implements SearchProvider {
  /** Minimum spacing between outbound searches from this instance. Concurrent
   * research branches otherwise burst into public engines and get every
   * working engine suspended at once. */
  private readonly minIntervalMs: number
  private nextSlotAt = 0

  constructor(options: { minIntervalMs?: number } = {}) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 0)
  }

  private async pace(now: () => number, signal?: AbortSignal): Promise<void> {
    if (this.minIntervalMs === 0) return
    const slot = Math.max(now(), this.nextSlotAt)
    this.nextSlotAt = slot + this.minIntervalMs
    const wait = slot - now()
    if (wait > 0) await waitFor(wait, signal)
  }

  readonly identity: ProviderIdentity = {
    id: 'searxng',
    label: 'SearXNG (Local)',
    vendor: 'searxng',
    origin: 'self-hosted',
    docsUrl: 'https://docs.searxng.org',
    licenseNote:
      'Self-hosted instance subject to AGPL-3.0; mounted google.py includes KeepIndex modification notice.',
  }

  readonly capabilities: ProviderCapabilities = {
    categories: ['general', 'it', 'science', 'social', 'videos'],
    freshness: true,
    dateRange: false,
    pagination: { kind: 'page', maxPage: 5 },
    language: true,
    region: false,
    safeSearch: true,
    maxCount: 50,
    resultFields: ['title', 'url', 'snippet', 'publishedDate', 'engines', 'score'],
    engineSelection: true,
  }

  readonly configFields: ProviderConfigField[] = [
    {
      key: 'url',
      label: 'SearXNG Base URL',
      kind: 'url',
      required: true,
      help: 'Loopback HTTP endpoint for the local SearXNG instance.',
      default: 'http://127.0.0.1:8888',
    },
  ]

  defaultConfig(): ProviderConfig {
    return {
      enabled: true,
      priority: 10,
      settings: {
        url: process.env.SEARXNG_URL || 'http://127.0.0.1:8888',
      },
      secrets: {},
      budgets: {
        requestsPerDay: null,
        monthlySpendUsd: null,
      },
    }
  }

  estimateUsage(_request: SearchRequest, _config: ProviderConfig): UsageEstimate {
    return {
      requests: 1,
      units: null,
      estimatedCost: null,
    }
  }

  async check(
    config: ProviderConfig,
    context: { fetch: typeof fetch; now: () => number }
  ): Promise<ProviderCheckResult> {
    const startedAt = context.now()
    const rawUrl = typeof config.settings.url === 'string' ? config.settings.url : ''
    const baseUrl = rawUrl.trim() ? rawUrl.trim().replace(/\/$/, '') : 'http://127.0.0.1:8888'
    const healthUrl = `${baseUrl}/healthz`

    try {
      const response = await context.fetch(healthUrl, {
        headers: { Accept: 'application/json, text/plain' },
        signal: AbortSignal.timeout(2500),
      })
      const latencyMs = Math.max(0, context.now() - startedAt)
      if (response.ok) {
        return { ok: true, detail: 'SearXNG is healthy', rate: null, latencyMs }
      }
      return {
        ok: false,
        kind: 'unavailable',
        detail: `SearXNG returned HTTP ${response.status}`,
        latencyMs,
      }
    } catch (error) {
      const latencyMs = Math.max(0, context.now() - startedAt)
      return {
        ok: false,
        kind: 'unavailable',
        detail: error instanceof Error ? error.message : 'SearXNG is unreachable',
        latencyMs,
      }
    }
  }

  async search(
    request: SearchRequest,
    config: ProviderConfig,
    context: { fetch: typeof fetch; now: () => number; log: (message: string) => void }
  ): Promise<ProviderOutcome> {
    const startedAt = context.now()

    const unsupported = findUnsupportedOption(request, this.capabilities)
    if (unsupported) {
      return unsupportedOption(this.identity.id, unsupported, 1, Math.max(0, context.now() - startedAt))
    }

    const rawUrl = typeof config.settings.url === 'string' ? config.settings.url : ''
    const baseUrl = rawUrl.trim() ? rawUrl.trim().replace(/\/$/, '') : 'http://127.0.0.1:8888'

    const parts: string[] = [`q=${encodeURIComponent(request.query)}`]
    if (request.category && request.category !== 'general') {
      parts.push(`categories=${encodeURIComponent(request.category)}`)
    }
    parts.push('format=json')

    if (request.engines && request.engines.length > 0) {
      parts.push(`engines=${encodeURIComponent(request.engines.join(','))}`)
    }

    if (request.freshness) {
      parts.push(`time_range=${encodeURIComponent(request.freshness)}`)
    }

    if (request.page && request.page > 0) {
      parts.push(`pageno=${encodeURIComponent(String(request.page + 1))}`)
    }

    if (request.language) {
      parts.push(`language=${encodeURIComponent(request.language)}`)
    }

    if (request.safeSearch) {
      const safeMap: Record<string, string> = {
        off: '0',
        moderate: '1',
        strict: '2',
      }
      parts.push(`safesearch=${encodeURIComponent(safeMap[request.safeSearch] ?? '1')}`)
    }

    const searchUrl = `${baseUrl}/search?${parts.join('&')}`

    try {
      await this.pace(context.now, request.signal)
      const response = await context.fetch(searchUrl, {
        signal: request.signal,
        headers: { Accept: 'application/json' },
        redirect: 'error',
      })

      const latencyMs = Math.max(0, context.now() - startedAt)

      if (!response.ok) {
        const retryAfterHeader = response.headers.get('retry-after')
        const retryAfterNum = retryAfterHeader ? Number.parseFloat(retryAfterHeader) : NaN
        const retryAfterMs = Number.isFinite(retryAfterNum)
          ? Math.min(5000, Math.max(0, Math.round(retryAfterNum * 1000)))
          : null

        const retryable =
          response.status === 408 ||
          response.status === 425 ||
          response.status === 429 ||
          response.status >= 500

        let kind: ProviderFailureKind = 'unavailable'
        if (response.status === 429) {
          kind = 'throttled'
        } else if (response.status === 408) {
          kind = 'timeout'
        } else if (response.status === 401 || response.status === 403) {
          kind = 'invalid-credentials'
        } else if (response.status < 500) {
          kind = 'malformed-response'
        }

        return {
          ok: false,
          provider: this.identity.id,
          kind,
          retryable,
          retryAfterMs,
          status: response.status,
          detail: `SearXNG returned HTTP ${response.status}`,
          attempts: 1,
          latencyMs,
        }
      }

      const contentType = response.headers.get('content-type') || ''
      const text = await response.text()

      if (
        contentType.includes('text/html') ||
        text.trim().startsWith('<html') ||
        text.trim().startsWith('<!DOCTYPE')
      ) {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'malformed-response',
          retryable: false,
          retryAfterMs: null,
          status: response.status,
          detail: 'SearXNG returned HTML instead of JSON',
          attempts: 1,
          latencyMs,
        }
      }

      let data: { results?: unknown; unresponsive_engines?: unknown }
      try {
        data = JSON.parse(text) as { results?: unknown; unresponsive_engines?: unknown }
      } catch {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'malformed-response',
          retryable: false,
          retryAfterMs: null,
          status: response.status,
          detail: 'Failed to parse SearXNG JSON response',
          attempts: 1,
          latencyMs,
        }
      }

      const rawResults = Array.isArray(data.results) ? data.results : []
      const seen = new Map<string, NormalizedResult>()

      for (const item of rawResults) {
        if (!item || typeof item !== 'object') continue
        const row = item as Record<string, unknown>
        const resultUrl = typeof row.url === 'string' ? row.url.trim() : ''
        if (!resultUrl || !isSafeHttpUrl(resultUrl)) continue

        const engines = Array.from(
          new Set(
            [
              ...(Array.isArray(row.engines) ? row.engines : []),
              ...(typeof row.engine === 'string' ? [row.engine] : []),
            ].filter((engine): engine is string => typeof engine === 'string' && engine.length > 0)
          )
        ).map((engine) => engine.slice(0, 40))

        const canonical = canonicalizeUrl(resultUrl)
        const publishedDate =
          typeof row.publishedDate === 'string' && row.publishedDate.trim()
            ? row.publishedDate.trim()
            : typeof row.publishedDateISO === 'string' && row.publishedDateISO.trim()
              ? row.publishedDateISO.trim()
              : null

        const dateConfidence: DateConfidence = publishedDate ? 'exact' : 'unknown'
        const existing = seen.get(canonical)

        if (existing) {
          existing.engines = Array.from(new Set([...existing.engines, ...engines]))
          const snippet = typeof row.content === 'string' ? row.content.trim() : ''
          if (snippet.length > existing.snippet.length) existing.snippet = snippet
          if (!existing.publishedDate && publishedDate) {
            existing.publishedDate = publishedDate
            existing.dateConfidence = 'exact'
          }
          const score = typeof row.score === 'number' && Number.isFinite(row.score) ? row.score : null
          if (score !== null && (existing.score === null || score > existing.score)) {
            existing.score = score
          }
          continue
        }

        seen.set(canonical, {
          title: typeof row.title === 'string' && row.title.trim() ? row.title.trim() : resultUrl,
          url: resultUrl,
          snippet: typeof row.content === 'string' ? row.content.trim() : '',
          publishedDate,
          dateConfidence,
          rank: seen.size + 1,
          score: typeof row.score === 'number' && Number.isFinite(row.score) ? row.score : null,
          provider: this.identity.id,
          engines: engines.length > 0 ? engines : [this.identity.id],
        })
      }

      const results = Array.from(seen.values()).slice(0, request.count)

      // Engine health extraction
      const liveEngines = Array.from(new Set(results.flatMap((r) => r.engines))).sort()
      const downEnginesMap = new Map<string, string>()

      if (Array.isArray(data.unresponsive_engines)) {
        for (const entry of data.unresponsive_engines) {
          if (Array.isArray(entry) && typeof entry[0] === 'string') {
            const engine = entry[0].trim()
            const reason = typeof entry[1] === 'string' ? entry[1].trim() : 'unresponsive'
            if (engine && !downEnginesMap.has(engine)) downEnginesMap.set(engine, reason)
          } else if (typeof entry === 'string') {
            const engine = entry.trim()
            if (engine && !downEnginesMap.has(engine)) downEnginesMap.set(engine, 'unresponsive')
          }
        }
      }

      const downEngines = Array.from(downEnginesMap, ([engine, reason]) => ({
        engine,
        reason,
      })).sort((a, b) => a.engine.localeCompare(b.engine))

      const degradedReasons: string[] = []
      let partial = false

      if (request.freshness) {
        degradedReasons.push('freshness filter active; engines without time_range support may be excluded by SearXNG')
      }

      const isCaptchaOrSuspended = (reason: string) =>
        /captcha|suspended|accessdenied|too many requests/i.test(reason)

      const hasFleetCaptcha = downEngines.length > 0 && downEngines.some((d) => isCaptchaOrSuspended(d.reason))

      if (results.length === 0 && hasFleetCaptcha) {
        partial = true
        degradedReasons.push('SearXNG fleet is challenged by CAPTCHA or suspended')
      } else if (downEngines.length > 0) {
        partial = true
        degradedReasons.push(`${downEngines.length} engine(s) were unresponsive`)
      }

      return {
        ok: true,
        provider: this.identity.id,
        results,
        partial,
        degradedReasons,
        engines: { live: liveEngines, down: downEngines },
        usage: { requests: 1, units: null, estimatedCost: null },
        rate: null,
        cache: 'miss',
        attempts: 1,
        latencyMs,
      }
    } catch (error) {
      const latencyMs = Math.max(0, context.now() - startedAt)
      if (request.signal?.aborted) {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'aborted',
          retryable: false,
          retryAfterMs: null,
          status: null,
          detail: 'SearXNG request aborted',
          attempts: 1,
          latencyMs,
        }
      }

      const isTimeout =
        error instanceof Error &&
        (error.name === 'TimeoutError' ||
          error.name === 'AbortError' ||
          /tim(?:e|ed)\s*out/i.test(error.message))

      return {
        ok: false,
        provider: this.identity.id,
        kind: isTimeout ? 'timeout' : 'unavailable',
        retryable: true,
        retryAfterMs: null,
        status: null,
        detail: error instanceof Error ? error.message : 'SearXNG connection failed',
        attempts: 1,
        latencyMs,
      }
    }
  }
}
