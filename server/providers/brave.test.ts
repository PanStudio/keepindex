import { describe, expect, test } from 'bun:test'
import { BraveSearchProvider } from './brave'
import { runProviderConformance } from './conformance'
import braveWebFixture from '../fixtures/providers/brave-web.json'
import braveNewsFixture from '../fixtures/providers/brave-news.json'
import type { ProviderConfig, ProviderContext, SearchRequest } from './contract'

const validConfig: ProviderConfig = {
  enabled: true,
  priority: 50,
  settings: {
    country: 'US',
    safesearch: 'moderate',
    costPerThousandUsd: 5,
  },
  secrets: {
    apiKey: 'test-brave-subscription-token-12345',
  },
  budgets: {
    requestsPerDay: 500,
    monthlySpendUsd: 25,
  },
}

const validRequest: SearchRequest = {
  query: 'keepindex private search',
  category: 'general',
  count: 10,
  purpose: 'discovery',
  deadlineMs: 5000,
}

runProviderConformance('Brave Search', () => new BraveSearchProvider(), {
  validRequest,
  validConfig,
  successResponseBody: braveWebFixture,
  requiresCredentials: true,
})

describe('Brave Search Adapter Specifics', () => {
  function createCaptureContext(responseBody: unknown, responseStatus = 200) {
    let capturedUrl = ''
    let capturedHeaders: HeadersInit | undefined

    const context: ProviderContext = {
      fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        capturedUrl = typeof input === 'string' ? input : input.toString()
        capturedHeaders = init?.headers
        return new Response(JSON.stringify(responseBody), {
          status: responseStatus,
          headers: { 'Content-Type': 'application/json' },
        })
      },
      now: () => 1718474400000,
      log: () => {},
    }

    return {
      context,
      getCapturedUrl: () => capturedUrl,
      getCapturedHeaders: () => capturedHeaders,
    }
  }

  test('maps freshness week to pw parameter', async () => {
    const provider = new BraveSearchProvider()
    const { context, getCapturedUrl } = createCaptureContext(braveWebFixture)

    const request: SearchRequest = {
      ...validRequest,
      freshness: 'week',
    }

    const outcome = await provider.search(request, validConfig, context)
    expect(outcome.ok).toBe(true)

    const parsedUrl = new URL(getCapturedUrl())
    expect(parsedUrl.searchParams.get('freshness')).toBe('pw')
  })

  test('maps date range to YYYY-MM-DDtoYYYY-MM-DD parameter', async () => {
    const provider = new BraveSearchProvider()
    const { context, getCapturedUrl } = createCaptureContext(braveWebFixture)

    const request: SearchRequest = {
      ...validRequest,
      dateRange: { from: '2024-01-01', to: '2024-01-31' },
    }

    const outcome = await provider.search(request, validConfig, context)
    expect(outcome.ok).toBe(true)

    const parsedUrl = new URL(getCapturedUrl())
    expect(parsedUrl.searchParams.get('freshness')).toBe('2024-01-01to2024-01-31')
  })

  test('maps page index to offset parameter', async () => {
    const provider = new BraveSearchProvider()
    const { context, getCapturedUrl } = createCaptureContext(braveWebFixture)

    const request: SearchRequest = {
      ...validRequest,
      page: 3,
    }

    const outcome = await provider.search(request, validConfig, context)
    expect(outcome.ok).toBe(true)

    const parsedUrl = new URL(getCapturedUrl())
    expect(parsedUrl.searchParams.get('offset')).toBe('3')
  })

  test('routes category news to the dedicated news search endpoint', async () => {
    const provider = new BraveSearchProvider()
    const { context, getCapturedUrl } = createCaptureContext(braveNewsFixture)

    const request: SearchRequest = {
      ...validRequest,
      category: 'news',
      query: 'keepindex release news',
    }

    const outcome = await provider.search(request, validConfig, context)
    expect(outcome.ok).toBe(true)

    const parsedUrl = new URL(getCapturedUrl())
    expect(parsedUrl.pathname).toBe('/res/v1/news/search')
    if (outcome.ok) {
      expect(outcome.results.length).toBe(2)
      expect(outcome.results[0].title).toContain('KeepIndex v1.2')
    }
  })

  test('correctly assigns dateConfidence for exact, approximate, and unknown dates', async () => {
    const provider = new BraveSearchProvider()
    const { context } = createCaptureContext(braveWebFixture)

    const outcome = await provider.search(validRequest, validConfig, context)
    expect(outcome.ok).toBe(true)

    if (outcome.ok) {
      expect(outcome.results.length).toBe(3)

      const exactResult = outcome.results[0]
      expect(exactResult.publishedDate).toBe('2024-05-15T12:00:00Z')
      expect(exactResult.dateConfidence).toBe('exact')

      const approxResult = outcome.results[1]
      expect(approxResult.publishedDate).toBeNull()
      expect(approxResult.dateConfidence).toBe('approximate')
      expect(approxResult.extra?.age).toBe('2 days ago')

      const unknownResult = outcome.results[2]
      expect(unknownResult.publishedDate).toBeNull()
      expect(unknownResult.dateConfidence).toBe('unknown')
    }
  })
})

test('Brave connection check gives up on a host that never answers', async () => {
  const provider = new BraveSearchProvider()
  const config = { ...provider.defaultConfig(), secrets: { apiKey: 'test-key' } }
  const context: ProviderContext = {
    fetch: ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    })) as typeof fetch,
    now: () => Date.now(),
    log: () => {},
  }
  const startedAt = Date.now()
  const result = await provider.check(config, context)
  expect(result.ok).toBe(false)
  expect(result.ok ? null : result.kind).toBe('timeout')
  expect(Date.now() - startedAt).toBeLessThan(4000)
}, 8000)
