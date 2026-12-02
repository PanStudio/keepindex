import {
  findUnsupportedOption,
  unsupportedOption,
  type DateConfidence,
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

const BRAVE_WEB_ENDPOINT = 'https://api.search.brave.com/res/v1/web/search'
const BRAVE_NEWS_ENDPOINT = 'https://api.search.brave.com/res/v1/news/search'

function parseRateSnapshot(headers: Headers, now: number): RateSnapshot | null {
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
      resetAt = resetNum > 1_000_000_000
        ? Math.round(resetNum * 1000)
        : Math.round(now + resetNum * 1000)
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
      return resetNum > 1_000_000_000
        ? Math.max(0, Math.round(resetNum * 1000 - now))
        : Math.max(0, Math.round(resetNum * 1000))
    }
  }

  return null
}

function parseBraveDate(pageAge?: string | null, age?: string | null): {
  publishedDate: string | null
  dateConfidence: DateConfidence
  extra?: Record<string, unknown>
} {
  if (typeof pageAge === 'string' && pageAge.trim()) {
    const trimmed = pageAge.trim()
    const isoPattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/
    if (isoPattern.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
      return {
        publishedDate: trimmed,
        dateConfidence: 'exact',
        ...(age ? { extra: { age } } : {}),
      }
    }
  }

  if (typeof age === 'string' && age.trim()) {
    return {
      publishedDate: null,
      dateConfidence: 'approximate',
      extra: { age: age.trim() },
    }
  }

  return {
    publishedDate: null,
    dateConfidence: 'unknown',
  }
}

type BraveRawResult = {
  title?: string
  url?: string
  description?: string
  page_age?: string
  age?: string
}

type BraveSearchResponse = {
  web?: {
    results?: BraveRawResult[]
  }
  news?: {
    results?: BraveRawResult[]
  }
  results?: BraveRawResult[]
  error?: string | { message?: string }
}

export class BraveSearchProvider implements SearchProvider {
  readonly identity: ProviderIdentity = {
    id: 'brave',
    label: 'Brave Search (unverified without key)',
    vendor: 'Brave Software',
    origin: 'billable',
    docsUrl: 'https://api-dashboard.search.brave.com/app/documentation/web-search/query',
    licenseNote: 'Live validation is unverified without an active paid subscription key.',
  }

  readonly capabilities: ProviderCapabilities = {
    categories: ['general', 'news'],
    freshness: true,
    dateRange: true,
    pagination: { kind: 'page', maxPage: 9 },
    language: true,
    region: true,
    safeSearch: true,
    maxCount: 20,
    resultFields: ['title', 'url', 'snippet', 'publishedDate'],
    engineSelection: false,
  }

  readonly configFields: ProviderConfigField[] = [
    {
      key: 'apiKey',
      label: 'API Key',
      kind: 'secret',
      required: true,
      help: 'Brave Search API subscription token. Requires an active paid subscription (credit card required for $5 monthly allowance).',
    },
    {
      key: 'country',
      label: 'Country',
      kind: 'text',
      required: false,
      default: 'US',
      help: 'Two-letter country code for region-specific results (for example US, GB, or DE).',
    },
    {
      key: 'safesearch',
      label: 'SafeSearch',
      kind: 'select',
      required: false,
      default: 'moderate',
      help: 'Filtering level for explicit content.',
      options: [
        { value: 'off', label: 'Off' },
        { value: 'moderate', label: 'Moderate' },
        { value: 'strict', label: 'Strict' },
      ],
    },
    {
      key: 'costPerThousandUsd',
      label: 'Estimated Cost per 1,000 Queries (USD)',
      kind: 'number',
      required: false,
      default: 5,
      help: 'Estimated cost in USD per 1,000 requests for local budget tracking.',
    },
  ]

  defaultConfig(): ProviderConfig {
    return {
      enabled: false,
      priority: 50,
      settings: {
        country: 'US',
        safesearch: 'moderate',
        costPerThousandUsd: 5,
      },
      secrets: {},
      budgets: {
        requestsPerDay: null,
        monthlySpendUsd: null,
      },
    }
  }

  estimateUsage(_request: SearchRequest, config: ProviderConfig): UsageEstimate {
    const costPerThousand = typeof config.settings.costPerThousandUsd === 'number'
      ? config.settings.costPerThousandUsd
      : 5
    return {
      requests: 1,
      units: 1,
      estimatedCost: {
        amount: Number((costPerThousand / 1000).toFixed(4)),
        currency: 'USD',
        estimate: true,
      },
    }
  }

  async check(config: ProviderConfig, context: { fetch: typeof fetch; now: () => number; log: (msg: string) => void }): Promise<ProviderCheckResult> {
    const apiKey = config.secrets.apiKey?.trim()
    if (!apiKey) {
      return {
        ok: false,
        kind: 'missing-credentials',
        detail: 'Missing required Brave Search API key.',
        latencyMs: 0,
      }
    }

    const start = context.now()
    const url = new URL(BRAVE_WEB_ENDPOINT)
    url.searchParams.set('q', 'keepindex connection check')
    url.searchParams.set('count', '1')

    try {
      const response = await context.fetch(url.toString(), {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'X-Subscription-Token': apiKey,
        },
        signal: AbortSignal.timeout(2500),
      })

      const latencyMs = Math.max(0, context.now() - start)
      const rate = parseRateSnapshot(response.headers, context.now())

      if (response.ok) {
        return {
          ok: true,
          detail: 'Connected to Brave Search.',
          rate,
          latencyMs,
        }
      }

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          kind: 'invalid-credentials',
          detail: `Authentication rejected with status ${response.status}. Verify the API token.`,
          latencyMs,
        }
      }

      if (response.status === 429) {
        return {
          ok: false,
          kind: 'throttled',
          detail: 'Brave Search rate limit exceeded.',
          latencyMs,
        }
      }

      if (response.status === 402) {
        return {
          ok: false,
          kind: 'quota-exhausted',
          detail: 'Brave Search quota or credits exhausted.',
          latencyMs,
        }
      }

      return {
        ok: false,
        kind: response.status >= 500 ? 'unavailable' : 'malformed-response',
        detail: `Brave Search check responded with status ${response.status}.`,
        latencyMs,
      }
    } catch (error) {
      const latencyMs = Math.max(0, context.now() - start)
      return {
        ok: false,
        kind: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable',
        detail: error instanceof Error ? error.message : 'Connection check failed.',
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

    const apiKey = config.secrets.apiKey?.trim()
    if (!apiKey) {
      const failure: ProviderFailure = {
        ok: false,
        provider: this.identity.id,
        kind: 'missing-credentials',
        retryable: false,
        retryAfterMs: null,
        status: null,
        detail: 'Brave Search requires an API key in configuration secrets.',
        attempts: 0,
        latencyMs: 0,
      }
      return failure
    }

    const start = context.now()
    const isNews = request.category === 'news'
    const endpoint = isNews ? BRAVE_NEWS_ENDPOINT : BRAVE_WEB_ENDPOINT
    const url = new URL(endpoint)

    url.searchParams.set('q', request.query)
    const count = Math.min(20, Math.max(1, request.count))
    url.searchParams.set('count', String(count))

    if (request.page !== undefined && request.page > 0) {
      url.searchParams.set('offset', String(Math.min(9, request.page)))
    }

    if (request.dateRange) {
      url.searchParams.set('freshness', `${request.dateRange.from}to${request.dateRange.to}`)
    } else if (request.freshness) {
      const freshnessMap: Record<string, string> = {
        day: 'pd',
        week: 'pw',
        month: 'pm',
        year: 'py',
      }
      url.searchParams.set('freshness', freshnessMap[request.freshness] ?? request.freshness)
    }

    if (request.language) {
      url.searchParams.set('search_lang', request.language)
    }

    const country = request.region || (config.settings.country as string) || 'US'
    url.searchParams.set('country', country)

    const safeSearch = request.safeSearch || (config.settings.safesearch as string) || 'moderate'
    url.searchParams.set('safesearch', safeSearch)

    try {
      const response = await context.fetch(url.toString(), {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'X-Subscription-Token': apiKey,
        },
        signal: request.signal,
      })

      const latencyMs = Math.max(0, context.now() - start)
      const now = context.now()
      const rate = parseRateSnapshot(response.headers, now)

      if (!response.ok) {
        let rawBodyText = ''
        try {
          rawBodyText = await response.text()
        } catch {
          rawBodyText = ''
        }

        const lowerBody = rawBodyText.toLowerCase()
        const isRateLimitText = lowerBody.includes('rate limit') || lowerBody.includes('ratelimit')
        const isQuotaBody = !isRateLimitText && (
          lowerBody.includes('quota')
          || lowerBody.includes('credit')
          || lowerBody.includes('balance')
          || lowerBody.includes('plan limit')
          || lowerBody.includes('subscription exhausted')
        )

        if (response.status === 402 || (response.status === 403 && isQuotaBody)) {
          return {
            ok: false,
            provider: this.identity.id,
            kind: 'quota-exhausted',
            retryable: false,
            retryAfterMs: null,
            status: response.status,
            detail: 'Brave Search quota or credits exhausted.',
            attempts: 1,
            latencyMs,
          }
        }

        if (response.status === 401 || response.status === 403) {
          return {
            ok: false,
            provider: this.identity.id,
            kind: 'invalid-credentials',
            retryable: false,
            retryAfterMs: null,
            status: response.status,
            detail: `Brave Search credentials rejected (${response.status}).`,
            attempts: 1,
            latencyMs,
          }
        }

        if (response.status === 429) {
          return {
            ok: false,
            provider: this.identity.id,
            kind: isQuotaBody ? 'quota-exhausted' : 'throttled',
            retryable: !isQuotaBody,
            retryAfterMs: parseRetryAfterMs(response.headers, now),
            status: 429,
            detail: isQuotaBody
              ? 'Brave Search quota exhausted.'
              : 'Brave Search rate limit exceeded.',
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
            detail: `Brave Search server error (${response.status}).`,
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
          detail: `Brave Search returned status ${response.status}.`,
          attempts: 1,
          latencyMs,
        }
      }

      let payload: BraveSearchResponse
      try {
        payload = await response.json() as BraveSearchResponse
      } catch {
        return {
          ok: false,
          provider: this.identity.id,
          kind: 'malformed-response',
          retryable: false,
          retryAfterMs: null,
          status: response.status,
          detail: 'Brave Search response was not valid JSON.',
          attempts: 1,
          latencyMs,
        }
      }

      const rawResults = payload.web?.results
        ?? payload.news?.results
        ?? payload.results
        ?? []

      const normalizedResults: NormalizedResult[] = []
      let rank = 1

      for (const item of rawResults) {
        if (!item.title || !item.url) {
          continue
        }

        const parsedDate = parseBraveDate(item.page_age, item.age)

        normalizedResults.push({
          title: item.title,
          url: item.url,
          snippet: item.description ?? '',
          publishedDate: parsedDate.publishedDate,
          dateConfidence: parsedDate.dateConfidence,
          rank: rank++,
          score: null,
          provider: this.identity.id,
          engines: ['brave'],
          ...(parsedDate.extra ? { extra: parsedDate.extra } : {}),
        })
      }

      const success: ProviderSuccess = {
        ok: true,
        provider: this.identity.id,
        results: normalizedResults,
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
          detail: 'Search request was aborted.',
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
          detail: 'Brave Search request timed out.',
          attempts: 1,
          latencyMs,
        }
      }

      return {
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
    }
  }
}

export const braveProvider = new BraveSearchProvider()
