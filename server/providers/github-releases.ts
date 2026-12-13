import {
  findUnsupportedOption,
  unsupportedOption,
  type NormalizedResult,
  type ProviderCapabilities,
  type ProviderCheckResult,
  type ProviderConfig,
  type ProviderConfigField,
  type ProviderFailure,
  type ProviderIdentity,
  type ProviderOutcome,
  type ProviderSuccess,
  type RateSnapshot,
  type SearchProvider,
  type SearchRequest,
  type UsageEstimate,
} from './contract'

const GITHUB_API_BASE = 'https://api.github.com'
const GITHUB_API_VERSION = '2022-11-28'
const GITHUB_ACCEPT = 'application/vnd.github+json'
const GITHUB_USER_AGENT = 'KeepIndex/1.2'

export function parseGitHubRepo(query: string): { owner: string; repo: string } | null {
  const trimmed = query.trim()
  if (!trimmed) {
    return null
  }

  const urlMatch = trimmed.match(/^(?:https?:\/\/)?github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git|\/.*)?$/)
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] }
  }

  const shortMatch = trimmed.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/)
  if (shortMatch) {
    return { owner: shortMatch[1], repo: shortMatch[2] }
  }

  return null
}

function parseRateSnapshot(headers: Headers): RateSnapshot | null {
  const remainingHeader = headers.get('x-ratelimit-remaining')
  const limitHeader = headers.get('x-ratelimit-limit')
  const resetHeader = headers.get('x-ratelimit-reset')

  if (remainingHeader === null && limitHeader === null && resetHeader === null) {
    return null
  }

  const remaining = remainingHeader !== null ? parseInt(remainingHeader, 10) : null
  const limit = limitHeader !== null ? parseInt(limitHeader, 10) : null

  let resetAt: number | null = null
  if (resetHeader !== null) {
    const resetNum = parseFloat(resetHeader)
    if (!Number.isNaN(resetNum)) {
      resetAt = Math.round(resetNum * 1000)
    }
  }

  return {
    remaining: Number.isFinite(remaining) ? remaining : null,
    limit: Number.isFinite(limit) ? limit : null,
    resetAt,
  }
}

function parseRetryAfterMs(headers: Headers, now: number): number | null {
  const retryAfter = headers.get('retry-after')
  if (retryAfter !== null) {
    const seconds = parseFloat(retryAfter)
    if (!Number.isNaN(seconds)) {
      return Math.max(0, Math.round(seconds * 1000))
    }
  }

  const resetHeader = headers.get('x-ratelimit-reset')
  if (resetHeader !== null) {
    const resetNum = parseFloat(resetHeader)
    if (!Number.isNaN(resetNum)) {
      return Math.max(0, Math.round(resetNum * 1000 - now))
    }
  }

  return null
}

type GitHubReleasePayload = {
  name?: string | null
  tag_name?: string
  html_url?: string
  body?: string | null
  published_at?: string | null
  created_at?: string | null
  prerelease?: boolean
  draft?: boolean
  assets?: Array<{ id: number; name: string; size: number }>
}

export class GitHubReleasesProvider implements SearchProvider {
  readonly identity: ProviderIdentity = {
    id: 'github-releases',
    label: 'GitHub Releases',
    vendor: 'GitHub',
    origin: 'keyless',
    docsUrl: 'https://docs.github.com/en/rest/releases/releases#get-the-latest-release',
    licenseNote: null,
  }

  readonly capabilities: ProviderCapabilities = {
    categories: ['releases'],
    freshness: false,
    dateRange: false,
    pagination: { kind: 'none' },
    language: false,
    region: false,
    safeSearch: false,
    maxCount: 1,
    resultFields: ['title', 'url', 'snippet', 'publishedDate'],
    engineSelection: false,
  }

  readonly configFields: ProviderConfigField[] = [
    {
      key: 'token',
      label: 'Personal Access Token',
      kind: 'secret',
      required: false,
      help: 'Optional GitHub personal access token to raise the hourly rate limit from 60 to 5,000 requests.',
    },
  ]

  defaultConfig(): ProviderConfig {
    return {
      enabled: true,
      priority: 30,
      settings: {},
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

  private buildHeaders(config: ProviderConfig): Record<string, string> {
    const headers: Record<string, string> = {
      'Accept': GITHUB_ACCEPT,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      'User-Agent': GITHUB_USER_AGENT,
    }
    const token = config.secrets.token?.trim()
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    return headers
  }

  async check(config: ProviderConfig, context: { fetch: typeof fetch; now: () => number; log: (msg: string) => void }): Promise<ProviderCheckResult> {
    const start = context.now()
    const url = `${GITHUB_API_BASE}/rate_limit`

    try {
      const response = await context.fetch(url, {
        method: 'GET',
        headers: this.buildHeaders(config),
        signal: AbortSignal.timeout(2500),
      })

      const latencyMs = Math.max(0, context.now() - start)
      const rate = parseRateSnapshot(response.headers)

      if (response.ok) {
        return {
          ok: true,
          detail: 'Connected to GitHub API rate limit endpoint.',
          rate,
          latencyMs,
        }
      }

      if (response.status === 401) {
        return {
          ok: false,
          kind: 'invalid-credentials',
          detail: 'GitHub personal access token rejected.',
          latencyMs,
        }
      }

      if (response.status === 403) {
        const remaining = response.headers.get('x-ratelimit-remaining')
        if (remaining === '0') {
          return {
            ok: false,
            kind: 'throttled',
            detail: 'GitHub API rate limit exhausted.',
            latencyMs,
          }
        }
        return {
          ok: false,
          kind: 'invalid-credentials',
          detail: 'GitHub access forbidden.',
          latencyMs,
        }
      }

      return {
        ok: false,
        kind: response.status >= 500 ? 'unavailable' : 'malformed-response',
        detail: `GitHub rate limit check returned status ${response.status}.`,
        latencyMs,
      }
    } catch (error) {
      const latencyMs = Math.max(0, context.now() - start)
      return {
        ok: false,
        kind: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable',
        detail: error instanceof Error ? error.message : 'GitHub rate limit check failed.',
        latencyMs,
      }
    }
  }

  async search(
    request: SearchRequest,
    config: ProviderConfig,
    context: { fetch: typeof fetch; now: () => number; log: (msg: string) => void }
  ): Promise<ProviderOutcome> {
    const unsupported = findUnsupportedOption(request, this.capabilities)
    if (unsupported) {
      return unsupportedOption(this.identity.id, unsupported, 0, 0)
    }

    const parsedRepo = parseGitHubRepo(request.query)
    if (!parsedRepo) {
      return unsupportedOption(
        this.identity.id,
        `query "${request.query}" (expected owner/repo or a github.com repository URL)`,
        0,
        0
      )
    }

    const start = context.now()
    const { owner, repo } = parsedRepo
    const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`

    try {
      const response = await context.fetch(url, {
        method: 'GET',
        headers: this.buildHeaders(config),
        signal: request.signal,
      })

      const latencyMs = Math.max(0, context.now() - start)
      const now = context.now()
      const rate = parseRateSnapshot(response.headers)

      if (response.status === 404) {
        const notFoundSuccess: ProviderSuccess = {
          ok: true,
          provider: this.identity.id,
          results: [],
          partial: false,
          degradedReasons: ['no published release'],
          engines: null,
          usage: this.estimateUsage(request, config),
          rate,
          cache: 'miss',
          attempts: 1,
          latencyMs,
        }
        return notFoundSuccess
      }

      if (!response.ok) {
        if (response.status === 401) {
          return {
            ok: false,
            provider: this.identity.id,
            kind: 'invalid-credentials',
            retryable: false,
            retryAfterMs: null,
            status: 401,
            detail: 'GitHub token rejected.',
            attempts: 1,
            latencyMs,
          }
        }

        if (response.status === 403) {
          const remaining = response.headers.get('x-ratelimit-remaining')
          const isThrottled = remaining === '0'

          if (isThrottled) {
            return {
              ok: false,
              provider: this.identity.id,
              kind: 'throttled',
              retryable: true,
              retryAfterMs: parseRetryAfterMs(response.headers, now),
              status: 403,
              detail: 'GitHub API rate limit exhausted.',
              attempts: 1,
              latencyMs,
            }
          }

          return {
            ok: false,
            provider: this.identity.id,
            kind: 'invalid-credentials',
            retryable: false,
            retryAfterMs: null,
            status: 403,
            detail: 'GitHub API request forbidden.',
            attempts: 1,
            latencyMs,
          }
        }

        if (response.status >= 500) {
          return {
            ok: false,
            provider: this.identity.id,
            kind: 'unavailable',
            retryable: true,
            retryAfterMs: parseRetryAfterMs(response.headers, now),
            status: response.status,
            detail: `GitHub server error with status ${response.status}.`,
            attempts: 1,
            latencyMs,
          }
        }

        return {
          ok: false,
          provider: this.identity.id,
          kind: 'malformed-response',
          retryable: false,
          retryAfterMs: null,
          status: response.status,
          detail: `GitHub API returned status ${response.status}.`,
          attempts: 1,
          latencyMs,
        }
      }

      let payload: GitHubReleasePayload
      try {
        payload = await response.json() as GitHubReleasePayload
      } catch {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'malformed-response',
          retryable: false,
          retryAfterMs: null,
          status: response.status,
          detail: 'GitHub release response was not valid JSON.',
          attempts: 1,
          latencyMs,
        }
      }

      const title = payload.name?.trim() || payload.tag_name || 'Release'
      const urlResult = payload.html_url || `https://github.com/${owner}/${repo}/releases`
      const snippet = (payload.body ?? '').slice(0, 600)
      const publishedDate = payload.published_at ?? null

      const result: NormalizedResult = {
        title,
        url: urlResult,
        snippet,
        publishedDate,
        dateConfidence: publishedDate ? 'exact' : 'unknown',
        rank: 1,
        score: null,
        provider: this.identity.id,
        engines: ['github-releases'],
        extra: {
          tagName: payload.tag_name ?? null,
          prerelease: Boolean(payload.prerelease),
          draft: Boolean(payload.draft),
          publishedAt: payload.published_at ?? null,
          createdAt: payload.created_at ?? null,
          assetsCount: Array.isArray(payload.assets) ? payload.assets.length : 0,
        },
      }

      const success: ProviderSuccess = {
        ok: true,
        provider: this.identity.id,
        results: [result],
        partial: false,
        degradedReasons: [],
        engines: null,
        usage: this.estimateUsage(request, config),
        rate,
        cache: 'miss',
        attempts: 1,
        latencyMs,
      }
      return success
    } catch (error) {
      const latencyMs = Math.max(0, context.now() - start)

      if (request.signal?.aborted) {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'aborted',
          retryable: false,
          retryAfterMs: null,
          status: null,
          detail: 'GitHub release request was aborted.',
          attempts: 1,
          latencyMs,
        }
      }

      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'timeout',
          retryable: true,
          retryAfterMs: null,
          status: null,
          detail: 'GitHub release request timed out.',
          attempts: 1,
          latencyMs,
        }
      }

      const failure: ProviderFailure = {
        ok: false,
        provider: this.identity.id,
        kind: 'unavailable',
        retryable: true,
        retryAfterMs: null,
        status: null,
        detail: error instanceof Error ? error.message : 'Network request failed.',
        attempts: 1,
        latencyMs,
      }
      return failure
    }
  }
}

export const gitHubReleasesProvider = new GitHubReleasesProvider()
