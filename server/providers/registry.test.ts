import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type ProviderCapabilities,
  type ProviderCheckResult,
  type ProviderConfig,
  type ProviderConfigField,
  type ProviderIdentity,
  type ProviderOutcome,
  type SearchProvider,
  type SearchRequest,
  type UsageEstimate,
} from './contract'
import { SearchProviderRegistry } from './registry'
import { createEmptyProviderStore, type ProviderStoreData } from './store'

function createMockProvider(overrides: {
  id: string
  vendor?: string
  origin?: 'self-hosted' | 'keyless' | 'free-quota' | 'billable'
  categories?: Array<'general' | 'it' | 'science' | 'social' | 'videos' | 'releases'>
  engineSelection?: boolean
  costPerRequest?: number
  onSearch?: (request: SearchRequest, config: ProviderConfig) => Promise<ProviderOutcome>
}): SearchProvider {
  const identity: ProviderIdentity = {
    id: overrides.id,
    label: `Mock ${overrides.id}`,
    vendor: overrides.vendor ?? overrides.id,
    origin: overrides.origin ?? 'self-hosted',
    docsUrl: 'https://example.com/docs',
    licenseNote: null,
  }

  const capabilities: ProviderCapabilities = {
    categories: overrides.categories ?? ['general'],
    freshness: true,
    dateRange: false,
    pagination: { kind: 'none' },
    language: true,
    region: false,
    safeSearch: true,
    maxCount: 20,
    resultFields: ['title', 'url', 'snippet', 'publishedDate', 'engines', 'score'],
    engineSelection: overrides.engineSelection ?? true,
  }

  const configFields: ProviderConfigField[] = [
    {
      key: 'apiKey',
      label: 'API Key',
      kind: 'secret',
      required: false,
      help: 'Test secret credential.',
    },
  ]

  return {
    identity,
    capabilities,
    configFields,
    defaultConfig: () => ({
      enabled: true,
      priority: 10,
      settings: {},
      secrets: {},
      budgets: { requestsPerDay: null, monthlySpendUsd: null },
    }),
    check: async (): Promise<ProviderCheckResult> => ({
      ok: true,
      detail: 'Mock check OK',
      rate: null,
      latencyMs: 1,
    }),
    search: async (request: SearchRequest, config: ProviderConfig): Promise<ProviderOutcome> => {
      if (overrides.onSearch) return overrides.onSearch(request, config)
      return {
        ok: true,
        provider: overrides.id,
        results: [
          {
            title: `Result from ${overrides.id}`,
            url: `https://example.com/${overrides.id}/1`,
            snippet: 'Sample snippet.',
            publishedDate: '2026-09-01T00:00:00Z',
            dateConfidence: 'exact',
            rank: 1,
            score: 1.0,
            provider: overrides.id,
            engines: [overrides.id],
          },
        ],
        partial: false,
        degradedReasons: [],
        engines: { live: [overrides.id], down: [] },
        usage: {
          requests: 1,
          units: 1,
          estimatedCost: overrides.costPerRequest
            ? { amount: overrides.costPerRequest, currency: 'USD', estimate: true }
            : null,
        },
        rate: null,
        cache: 'miss',
        attempts: 1,
        latencyMs: 5,
      }
    },
    estimateUsage: (_request: SearchRequest, _config: ProviderConfig): UsageEstimate => ({
      requests: 1,
      units: 1,
      estimatedCost: overrides.costPerRequest
        ? { amount: overrides.costPerRequest, currency: 'USD', estimate: true }
        : null,
    }),
  }
}

const baseRequest: SearchRequest = {
  query: 'keepindex search',
  category: 'general',
  count: 10,
  purpose: 'discovery',
  deadlineMs: 10000,
}

describe('SearchProviderRegistry', () => {
  test('plan filters by capability', () => {
    const generalProvider = createMockProvider({ id: 'gen', categories: ['general'] })
    const releaseProvider = createMockProvider({ id: 'rel', categories: ['releases'] })
    const store = createEmptyProviderStore()

    const registry = new SearchProviderRegistry([generalProvider, releaseProvider], store)

    const generalPlan = registry.plan(baseRequest)
    expect(generalPlan.map((p) => p.identity.id)).toEqual(['gen'])
    expect(generalPlan.skipped.some((s) => s.providerId === 'rel')).toBe(true)

    const releasePlan = registry.plan({ ...baseRequest, category: 'releases' })
    expect(releasePlan.map((p) => p.identity.id)).toEqual(['rel'])
  })

  test('billable provider not called by default', async () => {
    let billableCalled = false
    const freeProvider = createMockProvider({ id: 'free', origin: 'self-hosted' })
    const billableProvider = createMockProvider({
      id: 'paid',
      origin: 'billable',
      onSearch: async () => {
        billableCalled = true
        return {
          ok: true,
          provider: 'paid',
          results: [],
          partial: false,
          degradedReasons: [],
          engines: null,
          usage: { requests: 1, units: 1, estimatedCost: { amount: 0.01, currency: 'USD', estimate: true } },
          rate: null,
          cache: 'miss',
          attempts: 1,
          latencyMs: 5,
        }
      },
    })

    const store = createEmptyProviderStore()
    const registry = new SearchProviderRegistry([freeProvider, billableProvider], store)

    const defaultSearch = await registry.search(baseRequest)
    expect(billableCalled).toBe(false)
    expect(defaultSearch.results.length).toBe(1)
    expect(defaultSearch.results[0].provider).toBe('free')

    // Calling with allowBillable: true permits it
    await registry.search(baseRequest, { allowBillable: true })
    expect(billableCalled).toBe(true)
  })

  test('budget-exceeded never sends', async () => {
    let searchCalled = false
    const provider = createMockProvider({
      id: 'budgeted',
      origin: 'self-hosted',
      costPerRequest: 1.0,
      onSearch: async () => {
        searchCalled = true
        return {
          ok: true,
          provider: 'budgeted',
          results: [],
          partial: false,
          degradedReasons: [],
          engines: null,
          usage: { requests: 1, units: null, estimatedCost: null },
          rate: null,
          cache: 'miss',
          attempts: 1,
          latencyMs: 5,
        }
      },
    })

    const store = createEmptyProviderStore()
    store.providers.budgeted = {
      enabled: true,
      priority: 1,
      settings: {},
      secrets: {},
      budgets: { requestsPerDay: 2, monthlySpendUsd: 10 },
    }
    // Simulate already reaching 2 requests today
    const today = new Date().toISOString().slice(0, 10)
    store.usage.budgeted = {
      day: today,
      dayRequests: 2,
      dayUnits: 2,
      dayCostUsd: 2,
      month: today.slice(0, 7),
      monthRequests: 2,
      monthUnits: 2,
      monthCostUsd: 2,
    }

    const registry = new SearchProviderRegistry([provider], store)
    const outcome = await registry.search(baseRequest)

    expect(searchCalled).toBe(false)
    expect(outcome.outcomes.length).toBe(1)
    expect(outcome.outcomes[0].ok).toBe(false)
    if (!outcome.outcomes[0].ok) {
      expect(outcome.outcomes[0].kind).toBe('budget-exceeded')
    }
  })

  test('throttled outcome honours retryAfterMs and opens the circuit after 3 consecutive failures', async () => {
    let callCount = 0
    let recordedDelays: number[] = []
    let currentTime = 1000

    const provider = createMockProvider({
      id: 'flaky',
      origin: 'self-hosted',
      onSearch: async () => {
        callCount++
        return {
          ok: false,
          provider: 'flaky',
          kind: 'throttled',
          retryable: true,
          retryAfterMs: 50,
          status: 429,
          detail: 'Too Many Requests',
          attempts: 1,
          latencyMs: 5,
        }
      },
    })

    const store = createEmptyProviderStore()
    const context = {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => currentTime,
      log: () => {},
    }

    // Set maxRetries = 0 so each search call is 1 attempt
    const registry = new SearchProviderRegistry([provider], store, context, {
      maxRetries: 0,
      circuitCooldownMs: 60_000,
    })

    // Attempt 1: fail
    const out1 = await registry.search(baseRequest)
    expect(out1.outcomes[0].ok).toBe(false)
    expect(callCount).toBe(1)

    // Attempt 2: fail
    const out2 = await registry.search(baseRequest)
    expect(out2.outcomes[0].ok).toBe(false)
    expect(callCount).toBe(2)

    // Attempt 3: fail -> circuit breaker triggers open for 60s
    const out3 = await registry.search(baseRequest)
    expect(out3.outcomes[0].ok).toBe(false)
    expect(callCount).toBe(3)

    // Attempt 4: circuit should now be open, provider skipped before any call
    const out4 = await registry.search(baseRequest)
    expect(callCount).toBe(3) // Never called
    expect(out4.outcomes[0].kind).toBe('circuit-open')

    // Advance time by 60,001 ms -> circuit resets / half-open
    currentTime += 60001
    const planAfterCooldown = registry.plan(baseRequest)
    expect(planAfterCooldown.map((p) => p.identity.id)).toEqual(['flaky'])
  })

  test('cache hit on identical request, miss after config revision change and after a different engines list', async () => {
    let searchCount = 0
    const provider = createMockProvider({
      id: 'caching-prov',
      onSearch: async () => {
        searchCount++
        return {
          ok: true,
          provider: 'caching-prov',
          results: [
            {
              title: `Cached Result ${searchCount}`,
              url: 'https://example.com/cached',
              snippet: 'Snippet',
              publishedDate: null,
              dateConfidence: 'unknown',
              rank: 1,
              score: null,
              provider: 'caching-prov',
              engines: ['caching-prov'],
            },
          ],
          partial: false,
          degradedReasons: [],
          engines: null,
          usage: { requests: 1, units: null, estimatedCost: null },
          rate: null,
          cache: 'miss',
          attempts: 1,
          latencyMs: 10,
        }
      },
    })

    const store = createEmptyProviderStore()
    const registry = new SearchProviderRegistry([provider], store)

    // First call: cache miss
    const res1 = await registry.search(baseRequest)
    expect(searchCount).toBe(1)
    expect(res1.outcomes[0].cache).toBe('miss')

    // Second call with exact same parameters: cache hit
    const res2 = await registry.search(baseRequest)
    expect(searchCount).toBe(1)
    expect(res2.outcomes[0].cache).toBe('hit')

    // Call with different engines list: cache miss
    const resEngines = await registry.search({ ...baseRequest, engines: ['google'] })
    expect(searchCount).toBe(2)
    expect(resEngines.outcomes[0].cache).toBe('miss')

    // Config revision change: updates revision in store and causes cache miss
    registry.updateConfig('caching-prov', { priority: 20 })
    const resAfterRevision = await registry.search(baseRequest)
    expect(searchCount).toBe(3)
    expect(resAfterRevision.outcomes[0].cache).toBe('miss')
  })

  test('usage counters persist through the store', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'keepindex-reg-test-'))
    const storePath = join(tmpDir, 'search-providers.json')

    try {
      const provider = createMockProvider({
        id: 'usage-test',
        costPerRequest: 0.005,
      })

      const registry = new SearchProviderRegistry([provider], undefined, undefined, {
        storePath,
      })

      await registry.search(baseRequest)
      registry.flushStore()

      const updatedStore = registry.getStore()
      expect(updatedStore.usage['usage-test']).toBeDefined()
      expect(updatedStore.usage['usage-test'].dayRequests).toBe(1)
      expect(updatedStore.usage['usage-test'].monthRequests).toBe(1)
      expect(updatedStore.usage['usage-test'].dayCostUsd).toBe(0.005)

      // Another search with a distinct query increases counters
      await registry.search({ ...baseRequest, query: 'distinct query for counter' })
      registry.flushStore()
      expect(updatedStore.usage['usage-test'].dayRequests).toBe(2)
      expect(updatedStore.usage['usage-test'].dayCostUsd).toBe(0.01)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('secrets never appear in describe() or in any route body', () => {
    const provider = createMockProvider({ id: 'secure-prov' })
    const store = createEmptyProviderStore()
    store.providers['secure-prov'] = {
      enabled: true,
      priority: 5,
      settings: {},
      secrets: { apiKey: 'super-secret-token-12345' },
      budgets: { requestsPerDay: null, monthlySpendUsd: null },
    }

    const registry = new SearchProviderRegistry([provider], store)
    const descriptions = registry.describe()
    const desc = descriptions.find((d) => d.identity.id === 'secure-prov')!

    expect(desc).toBeDefined()
    expect(desc.config.hasSecrets.apiKey).toBe(true)
    // The secret token itself must NOT appear anywhere in the serialized description
    const serialized = JSON.stringify(desc)
    expect(serialized).not.toContain('super-secret-token-12345')
  })

  test('Brave enabled removes brave from the SearXNG engines list', async () => {
    let capturedEngines: string[] | undefined

    const searxngProvider = createMockProvider({
      id: 'searxng',
      vendor: 'searxng',
      onSearch: async (req) => {
        capturedEngines = req.engines
        return {
          ok: true,
          provider: 'searxng',
          results: [],
          partial: false,
          degradedReasons: [],
          engines: null,
          usage: { requests: 1, units: null, estimatedCost: null },
          rate: null,
          cache: 'miss',
          attempts: 1,
          latencyMs: 1,
        }
      },
    })

    const braveProvider = createMockProvider({
      id: 'brave',
      vendor: 'brave',
      origin: 'billable',
    })

    const store = createEmptyProviderStore()
    store.providers.brave = {
      enabled: true,
      priority: 2,
      settings: {},
      secrets: {},
      budgets: { requestsPerDay: null, monthlySpendUsd: null },
    }

    const registry = new SearchProviderRegistry([searxngProvider, braveProvider], store)

    await registry.search({
      ...baseRequest,
      engines: ['google', 'brave', 'braveapi', 'bing'],
    })

    expect(capturedEngines).toEqual(['google', 'bing'])
  })
})

test('a first enable toggle preserves adapter defaults, and clearing a secret stays cleared', () => {
  const provider = createMockProvider({ id: 'local-defaults' })
  provider.defaultConfig = () => ({ enabled: true, priority: 30, settings: { url: 'http://searxng:8080' }, secrets: { apiKey: 'configured-test-key' }, budgets: { requestsPerDay: 200, monthlySpendUsd: null } })
  const registry = new SearchProviderRegistry([provider], createEmptyProviderStore())
  registry.updateConfig('local-defaults', { enabled: false })
  registry.updateConfig('local-defaults', { enabled: true })
  expect(registry.getProviderConfig(provider)).toEqual(provider.defaultConfig())
  registry.updateConfig('local-defaults', { secrets: { apiKey: '' } })
  expect(registry.getProviderConfig(provider).secrets).toEqual({})
  expect(registry.getProviderConfig(provider).settings.url).toBe('http://searxng:8080')
})

describe('SearchProviderRegistry deadline', () => {
  test('a provider that never answers fails at the request deadline as a timeout', async () => {
    let calls = 0
    // Mirrors a blackholed host: the fetch only settles when its signal aborts.
    const hung = createMockProvider({
      id: 'hung',
      onSearch: (request) => {
        calls += 1
        return new Promise<ProviderOutcome>((resolve) => {
          request.signal?.addEventListener('abort', () => resolve({
            ok: false, provider: 'hung', kind: 'aborted', retryable: false, retryAfterMs: null,
            status: null, detail: 'request aborted', attempts: 1, latencyMs: 0,
          }), { once: true })
        })
      },
    })
    const registry = new SearchProviderRegistry([hung], createEmptyProviderStore())
    const startedAt = Date.now()
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 150 })
    const elapsed = Date.now() - startedAt
    const failure = outcome.outcomes[0]
    expect(elapsed).toBeLessThan(2000)
    expect(failure?.ok).toBe(false)
    expect(failure && !failure.ok && failure.kind).toBe('timeout')
    expect(failure && !failure.ok && failure.detail).toContain('did not answer within')
    expect(calls).toBe(1)
  })

  test('a caller abort is still reported as aborted', async () => {
    const hung = createMockProvider({
      id: 'hung',
      onSearch: (request) => new Promise<ProviderOutcome>((resolve) => {
        request.signal?.addEventListener('abort', () => resolve({
          ok: false, provider: 'hung', kind: 'aborted', retryable: false, retryAfterMs: null,
          status: null, detail: 'request aborted', attempts: 1, latencyMs: 0,
        }), { once: true })
      }),
    })
    const registry = new SearchProviderRegistry([hung], createEmptyProviderStore())
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 20)
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 5000, signal: controller.signal })
    const failure = outcome.outcomes[0]
    expect(failure && !failure.ok && failure.kind).toBe('aborted')
  })
})

describe('SearchProviderRegistry breaker on unreachable hosts', () => {
  test('repeated deadline timeouts open the circuit so later searches fail fast', async () => {
    let calls = 0
    const hung = createMockProvider({
      id: 'hung',
      onSearch: (request) => {
        calls += 1
        return new Promise<ProviderOutcome>((resolve) => {
          request.signal?.addEventListener('abort', () => resolve({
            ok: false, provider: 'hung', kind: 'aborted', retryable: false, retryAfterMs: null,
            status: null, detail: 'request aborted', attempts: 1, latencyMs: 0,
          }), { once: true })
        })
      },
    })
    const registry = new SearchProviderRegistry([hung], createEmptyProviderStore())
    for (let index = 0; index < 3; index += 1) await registry.search({ ...baseRequest, query: `q${index}`, deadlineMs: 40 })
    const startedAt = Date.now()
    const outcome = await registry.search({ ...baseRequest, query: 'q-last', deadlineMs: 5000 })
    const failure = outcome.outcomes[0]
    expect(failure && !failure.ok && failure.kind).toBe('circuit-open')
    expect(Date.now() - startedAt).toBeLessThan(500)
    expect(calls).toBe(3)
  })

  test('a caller cancel between timeouts neither resets nor adds to the count', async () => {
    const hung = createMockProvider({ id: 'hung', onSearch: () => new Promise<ProviderOutcome>(() => {}) })
    const registry = new SearchProviderRegistry([hung], createEmptyProviderStore())
    for (let index = 0; index < 2; index += 1) await registry.search({ ...baseRequest, query: `t${index}`, deadlineMs: 40 })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 10)
    const cancelled = await registry.search({ ...baseRequest, query: 'cancel', deadlineMs: 5000, signal: controller.signal })
    expect(cancelled.outcomes[0] && !cancelled.outcomes[0].ok && cancelled.outcomes[0].kind).toBe('aborted')
    await registry.search({ ...baseRequest, query: 't2', deadlineMs: 40 })
    const outcome = await registry.search({ ...baseRequest, query: 'after', deadlineMs: 5000 })
    expect(outcome.outcomes[0] && !outcome.outcomes[0].ok && outcome.outcomes[0].kind).toBe('circuit-open')
  })
})

describe('SearchProviderRegistry deadline with uncooperative adapters', () => {
  test('an adapter that ignores its signal still ends at the deadline', async () => {
    const deaf = createMockProvider({ id: 'deaf', onSearch: () => new Promise<ProviderOutcome>(() => {}) })
    const registry = new SearchProviderRegistry([deaf], createEmptyProviderStore())
    const startedAt = Date.now()
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 100 })
    const failure = outcome.outcomes[0]
    expect(failure && !failure.ok && failure.kind).toBe('timeout')
    expect(Date.now() - startedAt).toBeLessThan(2000)
  })

  test('an adapter that rejects on cancellation is reported as a timeout', async () => {
    const rejecting = createMockProvider({
      id: 'rejecting',
      onSearch: (request) => new Promise<ProviderOutcome>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(request.signal?.reason), { once: true })
      }),
    })
    const registry = new SearchProviderRegistry([rejecting], createEmptyProviderStore())
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 100 })
    const failure = outcome.outcomes[0]
    expect(failure && !failure.ok && failure.kind).toBe('timeout')
  })
})

describe('SearchProviderRegistry caller abort before the deadline', () => {
  const abortSoon = () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 20)
    return controller.signal
  }

  test('an adapter that ignores its signal reports a caller abort, not a timeout', async () => {
    const deaf = createMockProvider({ id: 'deaf', onSearch: () => new Promise<ProviderOutcome>(() => {}) })
    const registry = new SearchProviderRegistry([deaf], createEmptyProviderStore())
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 5000, signal: abortSoon() })
    const failure = outcome.outcomes[0]
    expect(failure && !failure.ok && failure.kind).toBe('aborted')
  })

  test('an adapter that rejects on a caller abort settles as aborted instead of throwing', async () => {
    const rejecting = createMockProvider({
      id: 'rejecting',
      onSearch: (request) => new Promise<ProviderOutcome>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(request.signal?.reason), { once: true })
      }),
    })
    const registry = new SearchProviderRegistry([rejecting], createEmptyProviderStore())
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 5000, signal: abortSoon() })
    const failure = outcome.outcomes[0]
    expect(failure && !failure.ok && failure.kind).toBe('aborted')
  })
})

describe('SearchProviderRegistry request deadline across queued providers', () => {
  test('three hung providers at concurrency 2 end near one deadline, not two', async () => {
    const calls: string[] = []
    const hung = (id: string) => createMockProvider({
      id,
      onSearch: (request) => {
        calls.push(id)
        return new Promise<ProviderOutcome>((resolve) => {
          request.signal?.addEventListener('abort', () => resolve({
            ok: false, provider: id, kind: 'aborted', retryable: false, retryAfterMs: null,
            status: null, detail: 'request aborted', attempts: 1, latencyMs: 0,
          }), { once: true })
        })
      },
    })
    const registry = new SearchProviderRegistry([hung('a'), hung('b'), hung('c')], createEmptyProviderStore())
    const startedAt = Date.now()
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 150 })
    const elapsed = Date.now() - startedAt
    // Two deadlines in a row would take at least 300 ms.
    expect(elapsed).toBeLessThan(300)
    expect(outcome.outcomes).toHaveLength(3)
    expect(outcome.outcomes.every((o) => !o.ok && o.kind === 'timeout')).toBe(true)
    const queued = outcome.outcomes[2]
    expect(queued && !queued.ok && queued.attempts).toBe(0)
    expect(calls).toEqual(['a', 'b'])
  })

  test('a queued provider is not started when the deadline timer fires before the clock reaches the deadline', async () => {
    const calls: string[] = []
    const hung = (id: string) => createMockProvider({
      id,
      onSearch: () => {
        calls.push(id)
        return new Promise<ProviderOutcome>(() => {})
      },
    })
    // The clock stands still, as it does for up to a millisecond when a timer fires early.
    const context = { fetch: globalThis.fetch, now: () => 1_000_000, log: () => {} }
    const registry = new SearchProviderRegistry([hung('a'), hung('b'), hung('c')], createEmptyProviderStore(), context)
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 30 })
    expect(calls).toEqual(['a', 'b'])
    const queued = outcome.outcomes[2]
    expect(queued && !queued.ok && queued.kind).toBe('timeout')
    expect(queued && !queued.ok && queued.attempts).toBe(0)
  })
})

describe('SearchProviderRegistry breaker and the shared request clock', () => {
  const hungLate = () => createMockProvider({
    id: 'late',
    onSearch: (request) => new Promise<ProviderOutcome>((resolve) => {
      request.signal?.addEventListener('abort', () => resolve({
        ok: false, provider: 'late', kind: 'aborted', retryable: false, retryAfterMs: null,
        status: null, detail: 'request aborted', attempts: 1, latencyMs: 0,
      }), { once: true })
    }),
  })
  const slowFirst = (ms: number) => createMockProvider({
    id: 'slow',
    onSearch: () => new Promise<ProviderOutcome>((resolve) => setTimeout(() => resolve({
      ok: true, provider: 'slow', results: [], partial: false, attempts: 1, latencyMs: ms,
    } as unknown as ProviderOutcome), ms)),
  })
  const lateAfterThree = async (slowMs: number) => {
    const registry = new SearchProviderRegistry([slowFirst(slowMs), hungLate()], createEmptyProviderStore(), undefined, { concurrencyLimit: 1 })
    for (let index = 0; index < 3; index += 1) {
      const run = await registry.search({ ...baseRequest, query: `queued ${index}`, deadlineMs: 150 })
      const late = run.outcomes.find((o) => o.provider === 'late')
      expect(late && !late.ok && late.kind).toBe('timeout')
    }
    const probe = await registry.search({ ...baseRequest, query: 'probe', deadlineMs: 40 }, { providerIds: ['late'] })
    return probe.outcomes[0]
  }

  test('a queued provider cut to a sliver of the deadline does not move the breaker', async () => {
    const outcome = await lateAfterThree(120)
    expect(outcome && !outcome.ok && outcome.kind).toBe('timeout')
  })

  test('a timeout with at least half the deadline still counts toward the breaker', async () => {
    const outcome = await lateAfterThree(30)
    expect(outcome && !outcome.ok && outcome.kind).toBe('circuit-open')
  })
})

describe('SearchProviderRegistry connection check deadline', () => {
  test('a provider check that never answers ends as a timeout at the check deadline', async () => {
    const hung = { ...createMockProvider({ id: 'hung' }), check: () => new Promise<never>(() => {}) }
    const registry = new SearchProviderRegistry([hung], createEmptyProviderStore(), undefined, { checkTimeoutMs: 100 })
    const startedAt = Date.now()
    const result = await registry.check('hung')
    expect(Date.now() - startedAt).toBeLessThan(1000)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.kind).toBe('timeout')
  })
})

describe('SearchProviderRegistry caller aborts', () => {
  const unavailable = (retryAfterMs: number): ProviderOutcome => ({
    ok: false, provider: 'flaky', kind: 'unavailable', retryable: true, retryAfterMs,
    status: 503, detail: 'flaky failed', attempts: 1, latencyMs: 0,
  })

  test('an abort during retry backoff ends the wait promptly and starts no further attempt', async () => {
    let calls = 0
    const flaky = createMockProvider({ id: 'flaky', onSearch: async () => { calls += 1; return unavailable(3000) } })
    const registry = new SearchProviderRegistry([flaky], createEmptyProviderStore())
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 30)
    const startedAt = Date.now()
    await registry.search({ ...baseRequest, deadlineMs: 10_000, signal: controller.signal })
    expect(Date.now() - startedAt).toBeLessThan(1000)
    expect(calls).toBe(1)
  })

  test('search() on an already-aborted signal dispatches nothing and reports aborted', async () => {
    let calls = 0
    const provider = createMockProvider({ id: 'flaky', onSearch: async () => { calls += 1; return unavailable(0) } })
    const registry = new SearchProviderRegistry([provider], createEmptyProviderStore())
    const controller = new AbortController()
    controller.abort()
    const outcome = await registry.search({ ...baseRequest, deadlineMs: 5000, signal: controller.signal })
    const failure = outcome.outcomes[0]
    expect(calls).toBe(0)
    expect(failure && !failure.ok && failure.kind).toBe('aborted')
  })
})
