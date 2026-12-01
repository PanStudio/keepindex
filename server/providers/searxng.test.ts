import { describe, expect, test } from 'bun:test'
import { SearxngSearchProvider } from './searxng'
import type { ProviderConfig, ProviderContext, SearchRequest } from './contract'

function createTestContext(handler: (url: string, init?: RequestInit) => Promise<Response>): {
  context: ProviderContext
  getCalls: () => Array<{ url: string; init?: RequestInit }>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const context: ProviderContext = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString()
      calls.push({ url, init })
      return handler(url, init)
    },
    now: () => 1700000000000,
    log: () => {},
  }
  return { context, getCalls: () => calls }
}

const baseConfig: ProviderConfig = {
  enabled: true,
  priority: 10,
  settings: { url: 'http://127.0.0.1:8888' },
  secrets: {},
  budgets: { requestsPerDay: null, monthlySpendUsd: null },
}

const baseRequest: SearchRequest = {
  query: 'test query',
  category: 'general',
  count: 10,
  purpose: 'discovery',
  deadlineMs: 10000,
}

describe('SearxngSearchProvider', () => {
  test('success normalization extracts safe items, dedupes by canonical URL, and normalizes fields', async () => {
    const provider = new SearxngSearchProvider()
    const { context } = createTestContext(async () => {
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'First Result',
              url: 'https://example.com/page1',
              content: 'First snippet text.',
              engine: 'google',
              publishedDate: '2026-09-01T12:00:00Z',
              score: 2.5,
            },
            {
              title: 'Duplicate Canonical',
              url: 'https://example.com/page1?utm_source=test',
              content: 'Longer snippet for page1.',
              engine: 'bing',
              score: 3.0,
            },
            {
              title: 'Unsafe Result',
              url: 'javascript:alert(1)',
              content: 'Unsafe',
              engine: 'duckduckgo',
            },
            {
              title: 'Second Result',
              url: 'https://example.com/page2',
              content: 'Second snippet.',
              engines: ['wikipedia', 'google'],
            },
          ],
          unresponsive_engines: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const outcome = await provider.search(baseRequest, baseConfig, context)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.results.length).toBe(2)
      expect(outcome.results[0].url).toBe('https://example.com/page1')
      expect(outcome.results[0].snippet).toBe('Longer snippet for page1.')
      expect(outcome.results[0].engines).toContain('google')
      expect(outcome.results[0].engines).toContain('bing')
      expect(outcome.results[0].publishedDate).toBe('2026-09-01T12:00:00Z')
      expect(outcome.results[0].dateConfidence).toBe('exact')
      expect(outcome.results[0].score).toBe(3.0)
      expect(outcome.results[1].url).toBe('https://example.com/page2')
      expect(outcome.results[1].engines).toEqual(['wikipedia', 'google'])
      expect(outcome.partial).toBe(false)
    }
  })

  test('CAPTCHA fleet reported as partial when all unresponsive engines indicate challenges', async () => {
    const provider = new SearxngSearchProvider()
    const { context } = createTestContext(async () => {
      return new Response(
        JSON.stringify({
          results: [],
          unresponsive_engines: [
            ['google', 'CAPTCHA requested'],
            ['brave', 'Suspended: too many requests'],
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const outcome = await provider.search(baseRequest, baseConfig, context)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.results.length).toBe(0)
      expect(outcome.partial).toBe(true)
      expect(outcome.degradedReasons.some((r) => r.includes('CAPTCHA') || r.includes('suspended'))).toBe(true)
      expect(outcome.engines?.down.length).toBe(2)
    }
  })

  test('429 response typed as throttled with parsed Retry-After header', async () => {
    const provider = new SearxngSearchProvider()
    const { context } = createTestContext(async () => {
      return new Response('Too Many Requests', {
        status: 429,
        headers: { 'Retry-After': '3' },
      })
    })

    const outcome = await provider.search(baseRequest, baseConfig, context)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.kind).toBe('throttled')
      expect(outcome.retryable).toBe(true)
      expect(outcome.retryAfterMs).toBe(3000)
      expect(outcome.status).toBe(429)
    }
  })

  test('HTML interstitial typed as malformed-response and not retryable', async () => {
    const provider = new SearxngSearchProvider()
    const { context } = createTestContext(async () => {
      return new Response('<html><head><title>Cloudflare Challenge</title></head><body>Blocked</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    })

    const outcome = await provider.search(baseRequest, baseConfig, context)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.kind).toBe('malformed-response')
      expect(outcome.retryable).toBe(false)
    }
  })

  test('refused connection typed as unavailable and retryable', async () => {
    const provider = new SearxngSearchProvider()
    const { context } = createTestContext(async () => {
      const error = new Error('connect ECONNREFUSED 127.0.0.1:8888')
      throw error
    })

    const outcome = await provider.search(baseRequest, baseConfig, context)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.kind).toBe('unavailable')
      expect(outcome.retryable).toBe(true)
    }
  })

  test('timeout typed as timeout and retryable', async () => {
    const provider = new SearxngSearchProvider()
    const { context } = createTestContext(async () => {
      const error = new Error('The request timed out')
      error.name = 'TimeoutError'
      throw error
    })

    const outcome = await provider.search(baseRequest, baseConfig, context)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.kind).toBe('timeout')
      expect(outcome.retryable).toBe(true)
    }
  })

  test('freshness passthrough passes time_range parameter and notes degradation', async () => {
    const provider = new SearxngSearchProvider()
    const { context, getCalls } = createTestContext(async () => {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const req: SearchRequest = {
      ...baseRequest,
      freshness: 'week',
    }

    const outcome = await provider.search(req, baseConfig, context)
    expect(outcome.ok).toBe(true)
    const call = getCalls()[0]
    expect(call.url).toContain('time_range=week')
    if (outcome.ok) {
      expect(outcome.degradedReasons.some((r) => r.includes('freshness'))).toBe(true)
    }
  })

  test('engine list passed through to engines query parameter', async () => {
    const provider = new SearxngSearchProvider()
    const { context, getCalls } = createTestContext(async () => {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const req: SearchRequest = {
      ...baseRequest,
      engines: ['google', 'bing', 'wikipedia'],
    }

    await provider.search(req, baseConfig, context)
    const call = getCalls()[0]
    expect(call.url).toContain('engines=google%2Cbing%2Cwikipedia')
  })
})

describe('outbound search pacing', () => {
  test('spaces concurrent searches by the configured interval', async () => {
    const provider = new SearxngSearchProvider({ minIntervalMs: 60 })
    const startedAt: number[] = []
    const context = {
      fetch: (async () => {
        startedAt.push(performance.now())
        return Response.json({ results: [] })
      }) as unknown as typeof fetch,
      now: () => performance.now(),
      log: () => {},
    }
    await Promise.all([0, 1, 2].map((index) => provider.search({ ...baseRequest, query: `q${index}` }, baseConfig, context)))
    expect(startedAt).toHaveLength(3)
    const gaps = startedAt.slice(1).map((time, index) => time - startedAt[index]!)
    expect(gaps.every((gap) => gap >= 50)).toBe(true)
  })

  test('does not wait when pacing is off', async () => {
    const provider = new SearxngSearchProvider()
    const begin = performance.now()
    const context = { fetch: (async () => Response.json({ results: [] })) as unknown as typeof fetch, now: () => performance.now(), log: () => {} }
    await Promise.all([0, 1, 2].map((index) => provider.search({ ...baseRequest, query: `q${index}` }, baseConfig, context)))
    expect(performance.now() - begin).toBeLessThan(50)
  })
})
