# Search Provider Architecture and Extension Guide

KeepIndex provides a modular search provider architecture for public retrieval. Rather than routing all queries through a monolithic search intermediary or assuming every engine supports identical query controls, KeepIndex models each upstream source as an autonomous, typed adapter that explicitly declares its capabilities.

## The Search Provider Contract

Every search adapter implements the `SearchProvider` interface defined in `server/providers/contract.ts`. Adapters are stateless workers that transform structured search requests into normalized results or typed failures.

### Provider Lifecycle and Methods

1. `identity`: Declares the unique provider identifier, human-readable label, vendor name, economic origin (`self-hosted`, `keyless`, `free-quota`, or `billable`), upstream documentation link, and any applicable licensing notes.
2. `capabilities`: Explicitly declares supported categories, pagination style, freshness options, date range filtering, language or region filtering, safe-search levels, and maximum supported result counts.
3. `configFields`: Defines the schema for settings rendered in the Settings user interface. Secret fields such as API keys are write-only in the frontend and are never returned over HTTP.
4. `defaultConfig()`: Returns default priorities, budget caps, and settings when an installation first encounters the provider.
5. `check(config, context)`: Executes a minimal, cheap verification call that consumes at most one billable request or inspects an upstream rate limit endpoint.
6. `search(request, config, context)`: Executes one search attempt and returns a typed `ProviderOutcome`.
7. `estimateUsage(request, config)`: Returns estimated requests, billable units, and projected costs before issuing a network call so that local budget ceilings can be enforced.

### Typed Failure Taxonomy

Adapters never throw raw errors to the registry. Network exceptions, protocol errors, and upstream status codes are mapped into typed `ProviderFailure` objects with explicit `retryable` and `retryAfterMs` fields:

* `missing-credentials`: Required secret configuration is absent. The adapter halts before issuing any network calls.
* `invalid-credentials`: The upstream API rejected the authentication token with status 401 or 403.
* `quota-exhausted`: The provider account has exhausted its paid balance or credit allowance.
* `budget-exceeded`: Local budget caps set by the user have been reached.
* `unsupported-option`: The request requested a feature outside the provider's declared capabilities.
* `throttled`: The provider is rate-limiting requests. The adapter inspects `Retry-After` or vendor-specific rate headers to report backoff timing.
* `timeout`: The request exceeded the configured deadline.
* `malformed-response`: Upstream output was unparseable or returned an unexpected payload structure.
* `unavailable`: Transient server failures such as HTTP 502, 503, or 504.
* `aborted`: The caller cancelled the search request via an `AbortSignal`.
* `circuit-open`: The registry temporarily suspended the provider following repeated consecutive failures.

## Services Handled by the Registry

Adapters remain small and testable because operational infrastructure lives centrally in `SearchProviderRegistry`:

1. **Retries and Backoff**: The registry orchestrates retries with jitter for outcomes marked `retryable: true`. Adapters never implement retry loops.
2. **Circuit Breaking**: Three consecutive server failures or rate limits trip a circuit breaker that cools down the provider for sixty seconds.
3. **Response Caching**: Responses are cached locally in SQLite based on query parameters, category, requested filters, and provider configuration revision.
4. **Budget Enforcement**: Daily request limits and monthly dollar ceilings are checked prior to dispatch using the provider's `estimateUsage` output.
5. **Usage Accounting**: Every outbound request records request counters and estimated financial expenditure for review in settings.

## The Conformance Suite

KeepIndex ships with an automated conformance harness in `server/providers/conformance.ts`. Every adapter must pass the conformance suite before deployment:

1. **Capabilities Honesty**: Verifies that options not declared in `capabilities` are rejected before network transmission using `findUnsupportedOption`.
2. **Field Normalization**: Validates that all items in `results` have strings for `title`, `url`, and `snippet`, and that `rank` starts at one.
3. **Date Integrity**: Verifies that `publishedDate` is only populated when an exact ISO date is returned by the upstream source. Approximate dates must set `publishedDate` to null and assign `dateConfidence` to `approximate`.
4. **Early Credential Validation**: Ensures that missing API keys fail immediately without invoking the network layer.
5. **Typed Authentication Failures**: Ensures 401 and 403 responses return `invalid-credentials` marked non-retryable.
6. **Throttling Detection**: Validates that 429 and rate-limited 403 responses produce `throttled` with `retryable: true` and appropriate backoff delays.
7. **Abort Handling**: Confirms that cancelled `AbortSignal` instances yield typed `aborted` or `timeout` outcomes.
8. **Malformed JSON Resilience**: Confirms that non-JSON responses yield typed `malformed-response` outcomes.
9. **503 Transient Handling**: Confirms that upstream 503 errors yield `unavailable` with `retryable: true`.
10. **Single-Request Health Checks**: Verifies that `check()` issues at most one HTTP call.

## Configuration Precedence

Provider configuration is evaluated in strict hierarchical order from broadest default to narrowest invocation:

1. **Packaged Defaults**: Coded defaults supplied by `defaultConfig()` on each adapter.
2. **Environment Variables**: Server environment variables (such as `BRAVE_SEARCH_API_KEY` or `GITHUB_TOKEN`) loaded on startup.
3. **User Overrides in SQLite**: Configuration persisted through the Settings UI, including enabled state, priority, custom budgets, and saved secrets.
4. **Per-Request Controls**: Explicit query parameters passed to the search API, such as category, freshness, language, and safe-search settings.

## Rationale for Direct Brave Search Adapter

SearXNG includes a built-in `braveapi` engine module, but KeepIndex connects directly to Brave Search via `server/providers/brave.ts`:

1. **Freshness and Offset Fidelity**: The SearXNG `braveapi` wrapper incorrectly maps pagination offsets and date-freshness filters, which disrupts KeepIndex retrieval planning and deep research iterations.
2. **Preventing Double Fan-out Costs**: When users pay for a Brave Search API plan, routing calls through SearXNG duplicates outbound requests across search passes and exhausts billable query budgets prematurely.
3. **Independent Engine Management**: When Brave Search is enabled directly in KeepIndex, the registry automatically unloads any upstream `braveapi` engines from SearXNG so that paid credits are spent strictly through the direct adapter.

Upstream documentation: [Brave Search API Documentation](https://api-dashboard.search.brave.com/app/documentation/web-search/query).

## Rationale for GitHub Releases Adapter

The `github-releases` adapter provides narrow, authoritative release verification:

1. **Grounding Software Questions**: When queries inquire about the latest release, tag names, changelogs, or published dates of an open-source project, general search results often cite out-of-date blog posts or secondary aggregators.
2. **Keyless By Default**: The GitHub API allows 60 requests per hour without authentication, enabling zero-configuration lookups. Users can supply an optional personal access token to raise the ceiling to 5,000 requests per hour.
3. **Structured Extra Metadata**: The adapter extracts release tags, publication dates, prerelease flags, and compiled binary asset counts into normalized results.

Upstream documentation: [GitHub Releases REST API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release).

## Live Verification Status

KeepIndex maintains transparent reporting regarding which integrations have been tested live:

* **GitHub Releases**: Verified live against production GitHub endpoints for public repositories and rate limit headers.
* **SearXNG**: Verified live against the local containerized instance and test suites.
* **Brave Search**: Verified against comprehensive conformance suites, synthetic web fixtures, and synthetic news payloads. Live production verification requires an active user subscription token and credit card on file with Brave Software.

## How to Add a New Search Provider

Adding a new search provider requires approximately 150 lines of TypeScript:

```typescript
import {
  findUnsupportedOption,
  unsupportedOption,
  type NormalizedResult,
  type ProviderCapabilities,
  type ProviderCheckResult,
  type ProviderConfig,
  type ProviderConfigField,
  type ProviderContext,
  type ProviderIdentity,
  type ProviderOutcome,
  type ProviderSuccess,
  type SearchProvider,
  type SearchRequest,
  type UsageEstimate,
} from './contract'

export class CustomSearchProvider implements SearchProvider {
  readonly identity: ProviderIdentity = {
    id: 'custom-provider',
    label: 'Custom Search API',
    vendor: 'Custom Vendor Inc',
    origin: 'free-quota',
    docsUrl: 'https://example.com/docs/api',
    licenseNote: null,
  }

  readonly capabilities: ProviderCapabilities = {
    categories: ['general'],
    freshness: false,
    dateRange: false,
    pagination: { kind: 'none' },
    language: false,
    region: false,
    safeSearch: false,
    maxCount: 10,
    resultFields: ['title', 'url', 'snippet', 'publishedDate'],
    engineSelection: false,
  }

  readonly configFields: ProviderConfigField[] = [
    {
      key: 'apiKey',
      label: 'API Token',
      kind: 'secret',
      required: true,
      help: 'Authentication key provided by the service.',
    },
  ]

  defaultConfig(): ProviderConfig {
    return {
      enabled: false,
      priority: 60,
      settings: {},
      secrets: {},
      budgets: { requestsPerDay: 100, monthlySpendUsd: null },
    }
  }

  estimateUsage(_request: SearchRequest, _config: ProviderConfig): UsageEstimate {
    return { requests: 1, units: 1, estimatedCost: null }
  }

  async check(config: ProviderConfig, context: ProviderContext): Promise<ProviderCheckResult> {
    const key = config.secrets.apiKey?.trim()
    if (!key) {
      return { ok: false, kind: 'missing-credentials', detail: 'Missing API key.', latencyMs: 0 }
    }
    const start = context.now()
    try {
      const res = await context.fetch('https://api.example.com/ping', {
        headers: { Authorization: `Bearer ${key}` },
      })
      const latencyMs = Math.max(0, context.now() - start)
      if (res.ok) {
        return { ok: true, detail: 'Connection verified.', rate: null, latencyMs }
      }
      return { ok: false, kind: res.status === 401 ? 'invalid-credentials' : 'unavailable', detail: 'Upstream returned an error.', latencyMs }
    } catch (err) {
      return { ok: false, kind: 'unavailable', detail: err instanceof Error ? err.message : 'Network error.', latencyMs: 0 }
    }
  }

  async search(request: SearchRequest, config: ProviderConfig, context: ProviderContext): Promise<ProviderOutcome> {
    const unsupported = findUnsupportedOption(request, this.capabilities)
    if (unsupported) return unsupportedOption(this.identity.id, unsupported)

    const key = config.secrets.apiKey?.trim()
    if (!key) {
      return {
        ok: false,
        provider: this.identity.id,
        kind: 'missing-credentials',
        retryable: false,
        retryAfterMs: null,
        status: null,
        detail: 'API key is missing.',
        attempts: 0,
        latencyMs: 0,
      }
    }

    const start = context.now()
    const url = new URL('https://api.example.com/search')
    url.searchParams.set('q', request.query)

    try {
      const response = await context.fetch(url.toString(), {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: request.signal,
      })
      const latencyMs = Math.max(0, context.now() - start)

      if (!response.ok) {
        return {
          ok: false,
          provider: this.identity.id,
          kind: response.status === 401 ? 'invalid-credentials' : response.status === 429 ? 'throttled' : 'unavailable',
          retryable: response.status === 429 || response.status >= 500,
          retryAfterMs: null,
          status: response.status,
          detail: `Upstream error with status ${response.status}.`,
          attempts: 1,
          latencyMs,
        }
      }

      const data = await response.json() as { items?: Array<{ title: string; link: string; snippet: string; date?: string }> }
      const results: NormalizedResult[] = (data.items ?? []).map((item, idx) => ({
        title: item.title,
        url: item.link,
        snippet: item.snippet,
        publishedDate: item.date ?? null,
        dateConfidence: item.date ? 'exact' : 'unknown',
        rank: idx + 1,
        score: null,
        provider: this.identity.id,
        engines: [this.identity.id],
      }))

      const outcome: ProviderSuccess = {
        ok: true,
        provider: this.identity.id,
        results,
        partial: false,
        degradedReasons: [],
        engines: null,
        usage: this.estimateUsage(request, config),
        rate: null,
        cache: 'miss',
        attempts: 1,
        latencyMs,
      }
      return outcome
    } catch (err) {
      const latencyMs = Math.max(0, context.now() - start)
      return {
        ok: false,
        provider: this.identity.id,
        kind: request.signal?.aborted ? 'aborted' : 'unavailable',
        retryable: !request.signal?.aborted,
        retryAfterMs: null,
        status: null,
        detail: err instanceof Error ? err.message : 'Search failed.',
        attempts: 1,
        latencyMs,
      }
    }
  }
}
```
