// @ts-ignore
import { describe, expect, test } from 'bun:test'
import {
  findUnsupportedOption,
  type ProviderConfig,
  type ProviderContext,
  type SearchProvider,
  type SearchRequest,
} from './contract'

export type ConformanceFixtures = {
  validRequest: SearchRequest
  validConfig: ProviderConfig
  successResponseBody: unknown
  successHeaders?: Record<string, string>
  requiresCredentials?: boolean
  unsupportedRequest?: SearchRequest
}

function createMockContext(handler: (url: string, init?: RequestInit) => Promise<Response>): {
  context: ProviderContext
  getCalls: () => Array<{ url: string; init?: RequestInit }>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const context: ProviderContext = {
    fetch: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString()
      calls.push({ url, init })
      return handler(url, init)
    },
    now: () => 1718474400000,
    log: () => {},
  }
  return { context, getCalls: () => calls }
}

export function runProviderConformance(
  name: string,
  factory: () => SearchProvider,
  fixtures: ConformanceFixtures
): void {
  describe(`Provider Conformance Suite: ${name}`, () => {
    test('capabilities honest: findUnsupportedOption rejects options not declared', async () => {
      const provider = factory()
      const unsupported = fixtures.unsupportedRequest ?? {
        ...fixtures.validRequest,
        category: 'videos' as const,
      }

      const checkOption = findUnsupportedOption(unsupported, provider.capabilities)
      expect(checkOption).not.toBeNull()

      const { context } = createMockContext(async () => {
        return new Response('{}', { status: 200 })
      })

      const outcome = await provider.search(unsupported, fixtures.validConfig, context)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind).toBe('unsupported-option')
        expect(outcome.retryable).toBe(false)
      }
    })

    test('success normalizes required fields and never invents publishedDate', async () => {
      const provider = factory()
      const { context } = createMockContext(async () => {
        return new Response(JSON.stringify(fixtures.successResponseBody), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            ...(fixtures.successHeaders ?? {}),
          },
        })
      })

      const outcome = await provider.search(fixtures.validRequest, fixtures.validConfig, context)
      expect(outcome.ok).toBe(true)

      if (outcome.ok) {
        expect(outcome.provider).toBe(provider.identity.id)
        expect(Array.isArray(outcome.results)).toBe(true)
        expect(typeof outcome.usage.requests).toBe('number')
        expect(outcome.usage.requests).toBeGreaterThanOrEqual(1)

        for (const result of outcome.results) {
          expect(typeof result.title).toBe('string')
          expect(typeof result.url).toBe('string')
          expect(typeof result.snippet).toBe('string')
          expect(typeof result.rank).toBe('number')
          expect(result.rank).toBeGreaterThanOrEqual(1)
          expect(result.provider).toBe(provider.identity.id)
          expect(Array.isArray(result.engines)).toBe(true)

          if (result.publishedDate !== null) {
            expect(result.dateConfidence).toBe('exact')
            expect(Number.isNaN(Date.parse(result.publishedDate))).toBe(false)
          } else {
            expect(result.dateConfidence === 'approximate' || result.dateConfidence === 'unknown').toBe(true)
          }
        }
      }
    })

    test('missing credentials fail before any fetch occurs', async () => {
      const provider = factory()
      if (!fixtures.requiresCredentials) {
        expect(provider.identity.origin === 'keyless' || provider.configFields.every((f) => !f.required)).toBe(true)
        return
      }

      const emptyConfig: ProviderConfig = {
        ...fixtures.validConfig,
        secrets: {},
      }

      const { context, getCalls } = createMockContext(async () => {
        return new Response('{}', { status: 200 })
      })

      const outcome = await provider.search(fixtures.validRequest, emptyConfig, context)
      expect(getCalls().length).toBe(0)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind).toBe('missing-credentials')
        expect(outcome.retryable).toBe(false)
      }
    })

    test('invalid credentials typed correctly without retry', async () => {
      const provider = factory()
      const { context } = createMockContext(async () => {
        return new Response(JSON.stringify({ error: 'Unauthorized token' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      })

      const outcome = await provider.search(fixtures.validRequest, fixtures.validConfig, context)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind).toBe('invalid-credentials')
        expect(outcome.retryable).toBe(false)
      }
    })

    test('throttled response typed correctly with retryable flag true', async () => {
      const provider = factory()
      const { context } = createMockContext(async () => {
        const isGithub = provider.identity.id === 'github-releases'
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': '1718474460',
        }
        return new Response(JSON.stringify({ message: 'Rate limit exceeded' }), {
          status: isGithub ? 403 : 429,
          headers,
        })
      })

      const outcome = await provider.search(fixtures.validRequest, fixtures.validConfig, context)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind).toBe('throttled')
        expect(outcome.retryable).toBe(true)
      }
    })

    test('timeout and abort signals typed as aborted or timeout', async () => {
      const provider = factory()
      const controller = new AbortController()
      controller.abort()

      const { context } = createMockContext(async () => {
        const error = new Error('The operation was aborted')
        error.name = 'AbortError'
        throw error
      })

      const requestWithAbort: SearchRequest = {
        ...fixtures.validRequest,
        signal: controller.signal,
      }

      const outcome = await provider.search(requestWithAbort, fixtures.validConfig, context)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind === 'aborted' || outcome.kind === 'timeout').toBe(true)
      }
    })

    test('malformed JSON response typed as malformed-response', async () => {
      const provider = factory()
      const { context } = createMockContext(async () => {
        return new Response('<html><head><title>502 Bad Gateway</title></head><body>Bad Gateway</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      })

      const outcome = await provider.search(fixtures.validRequest, fixtures.validConfig, context)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind).toBe('malformed-response')
        expect(outcome.retryable).toBe(false)
      }
    })

    test('unavailable 503 response typed as retryable', async () => {
      const provider = factory()
      const { context } = createMockContext(async () => {
        return new Response(JSON.stringify({ error: 'Service Unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      })

      const outcome = await provider.search(fixtures.validRequest, fixtures.validConfig, context)
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.kind).toBe('unavailable')
        expect(outcome.retryable).toBe(true)
      }
    })

    test('estimateUsage returns valid estimate metrics', () => {
      const provider = factory()
      const estimate = provider.estimateUsage(fixtures.validRequest, fixtures.validConfig)
      expect(typeof estimate.requests).toBe('number')
      expect(estimate.requests).toBeGreaterThanOrEqual(1)
    })

    test('check issues at most one upstream request', async () => {
      const provider = factory()
      const { context, getCalls } = createMockContext(async () => {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      })

      await provider.check(fixtures.validConfig, context)
      expect(getCalls().length).toBeLessThanOrEqual(1)
    })
  })
}
