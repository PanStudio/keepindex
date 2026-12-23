import { describe, expect, test } from 'bun:test'
import { GitHubReleasesProvider, parseGitHubRepo } from './github-releases'
import { runProviderConformance } from './conformance'
import githubReleaseLatestFixture from '../fixtures/providers/github-release-latest.json'
import type { ProviderConfig, ProviderContext, SearchRequest } from './contract'

const validConfig: ProviderConfig = {
  enabled: true,
  priority: 30,
  settings: {},
  secrets: {},
  budgets: {
    requestsPerDay: null,
    monthlySpendUsd: null,
  },
}

const validRequest: SearchRequest = {
  query: 'panmorphic/keepindex',
  category: 'releases',
  count: 1,
  purpose: 'release-lookup',
  deadlineMs: 5000,
}

runProviderConformance('GitHub Releases', () => new GitHubReleasesProvider(), {
  validRequest,
  validConfig,
  successResponseBody: githubReleaseLatestFixture,
  requiresCredentials: false,
})

describe('GitHub Releases Adapter Specifics', () => {
  function createCaptureContext(responseBody: unknown, responseStatus = 200) {
    let capturedUrl = ''
    let capturedHeaders: Record<string, string> = {}

    const context: ProviderContext = {
      fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        capturedUrl = typeof input === 'string' ? input : input.toString()
        capturedHeaders = (init?.headers as Record<string, string>) ?? {}
        return new Response(JSON.stringify(responseBody), {
          status: responseStatus,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining': '55',
            'x-ratelimit-limit': '60',
            'x-ratelimit-reset': '1718474500',
          },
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

  test('parseGitHubRepo accepts owner/repo and diverse github URL formats', () => {
    expect(parseGitHubRepo('facebook/react')).toEqual({ owner: 'facebook', repo: 'react' })
    expect(parseGitHubRepo('https://github.com/panmorphic/keepindex')).toEqual({ owner: 'panmorphic', repo: 'keepindex' })
    expect(parseGitHubRepo('https://github.com/panmorphic/keepindex/releases')).toEqual({ owner: 'panmorphic', repo: 'keepindex' })
    expect(parseGitHubRepo('https://github.com/panmorphic/keepindex/releases/tag/v1.0')).toEqual({ owner: 'panmorphic', repo: 'keepindex' })
    expect(parseGitHubRepo('http://github.com/torvalds/linux.git')).toEqual({ owner: 'torvalds', repo: 'linux' })
    expect(parseGitHubRepo('github.com/vercel/next.js')).toEqual({ owner: 'vercel', repo: 'next.js' })
  })

  test('rejects queries that cannot be parsed as repository targets', async () => {
    const provider = new GitHubReleasesProvider()
    const { context } = createCaptureContext(githubReleaseLatestFixture)

    const invalidRequest: SearchRequest = {
      ...validRequest,
      query: 'just some search text without repository owner',
    }

    const outcome = await provider.search(invalidRequest, validConfig, context)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.kind).toBe('unsupported-option')
      expect(outcome.detail).toContain('expected owner/repo')
    }
  })

  test('extracts release metadata into normalized result and extra fields', async () => {
    const provider = new GitHubReleasesProvider()
    const { context, getCapturedUrl } = createCaptureContext(githubReleaseLatestFixture)

    const outcome = await provider.search(validRequest, validConfig, context)
    expect(outcome.ok).toBe(true)

    expect(getCapturedUrl()).toBe('https://api.github.com/repos/panmorphic/keepindex/releases/latest')

    if (outcome.ok) {
      expect(outcome.results.length).toBe(1)
      const res = outcome.results[0]
      expect(res.title).toBe('KeepIndex v1.2.0: Modular Providers')
      expect(res.url).toBe('https://github.com/panmorphic/keepindex/releases/tag/v1.2.0')
      expect(res.publishedDate).toBe('2024-06-15T18:00:00Z')
      expect(res.dateConfidence).toBe('exact')
      expect(res.extra?.tagName).toBe('v1.2.0')
      expect(res.extra?.prerelease).toBe(false)
      expect(res.extra?.draft).toBe(false)
      expect(res.extra?.assetsCount).toBe(1)
    }
  })

  test('treats 404 response as a successful search with zero results and degradedReason', async () => {
    const provider = new GitHubReleasesProvider()
    const { context } = createCaptureContext({ message: 'Not Found' }, 404)

    const outcome = await provider.search(validRequest, validConfig, context)
    expect(outcome.ok).toBe(true)

    if (outcome.ok) {
      expect(outcome.results.length).toBe(0)
      expect(outcome.degradedReasons).toEqual(['no published release'])
    }
  })

  test('attaches Authorization header only when token secret is supplied', async () => {
    const provider = new GitHubReleasesProvider()
    const { context, getCapturedHeaders } = createCaptureContext(githubReleaseLatestFixture)

    const configWithToken: ProviderConfig = {
      ...validConfig,
      secrets: { token: 'ghp_secret_token_value_987' },
    }

    await provider.search(validRequest, configWithToken, context)
    expect(getCapturedHeaders().Authorization).toBe('Bearer ghp_secret_token_value_987')
  })
})

test('GitHub connection check gives up on a host that never answers', async () => {
  const provider = new GitHubReleasesProvider()
  const context: ProviderContext = {
    fetch: ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    })) as typeof fetch,
    now: () => Date.now(),
    log: () => {},
  }
  const startedAt = Date.now()
  const result = await provider.check(provider.defaultConfig(), context)
  expect(result.ok).toBe(false)
  expect(result.ok ? null : result.kind).toBe('timeout')
  expect(Date.now() - startedAt).toBeLessThan(4000)
}, 8000)
