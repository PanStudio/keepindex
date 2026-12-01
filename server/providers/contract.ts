/**
 * Search provider contract.
 *
 * A provider is anything that can answer a public search request: the
 * self-hosted SearXNG instance, a keyed vendor API, or a narrow lookup such as
 * a repository's release ledger. Providers declare capabilities instead of
 * pretending they all accept identical controls; the registry plans requests
 * against those declarations and turns every failure into a typed value that
 * routes, diagnostics, and tests can reason about.
 *
 * Type-only module: nothing here imports fetch, the database, or settings.
 */

/** Where the provider runs and who pays for it. */
export type ProviderOrigin = 'self-hosted' | 'keyless' | 'free-quota' | 'billable'

export type SearchCategory = 'general' | 'news' | 'it' | 'science' | 'social' | 'videos' | 'releases'

export type Freshness = 'day' | 'week' | 'month' | 'year'

export type ProviderIdentity = {
  /** Stable id used in configuration, provenance, and diagnostics. */
  id: string
  label: string
  vendor: string
  origin: ProviderOrigin
  /** Upstream documentation consulted when the adapter was written. */
  docsUrl: string
  /** Licensing or reuse constraints worth surfacing; null when none apply. */
  licenseNote: string | null
}

export type ProviderCapabilities = {
  categories: SearchCategory[]
  freshness: boolean
  dateRange: boolean
  pagination: { kind: 'none' } | { kind: 'page'; maxPage: number } | { kind: 'offset'; maxOffset: number }
  language: boolean
  region: boolean
  safeSearch: boolean
  /** Largest `count` the provider honours in one request. */
  maxCount: number
  /** Which normalized fields the provider can actually populate. */
  resultFields: Array<'title' | 'url' | 'snippet' | 'publishedDate' | 'engines' | 'score' | 'thumbnail'>
  /** Per-request engine selection (SearXNG `engines=`); other providers report false. */
  engineSelection: boolean
}

/** Why a request is leaving the machine. Recorded, never sent upstream. */
export type SearchPurpose = 'discovery' | 'research-subquestion' | 'gap-fill' | 'release-lookup' | 'connection-check'

export type SearchRequest = {
  /**
   * The exact text that may be disclosed to the provider. Callers must build
   * it only from the user's query and its explicit public expansions; private
   * passages, saved text, history URLs, and local paths never belong here.
   */
  query: string
  category: SearchCategory
  count: number
  freshness?: Freshness
  dateRange?: { from: string; to: string }
  /** Zero-based page for page-style pagination. */
  page?: number
  language?: string
  region?: string
  safeSearch?: 'off' | 'moderate' | 'strict'
  /** SearXNG-style engine names; ignored by providers without engineSelection. */
  engines?: string[]
  purpose: SearchPurpose
  signal?: AbortSignal
  /** Hard wall-clock deadline for the whole call including retries. */
  deadlineMs: number
}

export type DateConfidence = 'exact' | 'approximate' | 'unknown'

export type NormalizedResult = {
  title: string
  url: string
  snippet: string
  /** ISO-8601 when known. Never invented from retrieval time. */
  publishedDate: string | null
  dateConfidence: DateConfidence
  /** 1-based position inside the provider's own response. */
  rank: number
  /** Provider-native relevance score when one exists; not comparable across providers. */
  score: number | null
  provider: string
  /** Upstream engines for meta-search providers; `[provider]` otherwise. */
  engines: string[]
  /** Optional richer typed payload, e.g. a release record. */
  extra?: Record<string, unknown>
}

export type ProviderFailureKind =
  | 'missing-credentials'
  | 'invalid-credentials'
  | 'quota-exhausted'
  | 'budget-exceeded'
  | 'unsupported-option'
  | 'throttled'
  | 'timeout'
  | 'malformed-response'
  | 'unavailable'
  | 'aborted'
  | 'circuit-open'

export type ProviderFailure = {
  ok: false
  provider: string
  kind: ProviderFailureKind
  retryable: boolean
  /** Honoured from Retry-After or vendor rate headers when present. */
  retryAfterMs: number | null
  status: number | null
  detail: string
  attempts: number
  latencyMs: number
}

export type UsageEstimate = {
  requests: number
  /** Billable units the vendor counts, when different from requests. */
  units: number | null
  /** Always an estimate. A local counter is not the vendor's invoice. */
  estimatedCost: { amount: number; currency: 'USD'; estimate: true } | null
}

export type RateSnapshot = {
  remaining: number | null
  limit: number | null
  resetAt: number | null
}

export type ProviderSuccess = {
  ok: true
  provider: string
  results: NormalizedResult[]
  /** True when the provider answered but part of its fleet or page failed. */
  partial: boolean
  degradedReasons: string[]
  /** Engines observed answering or failing, for meta-search providers. */
  engines: { live: string[]; down: Array<{ engine: string; reason: string }> } | null
  usage: UsageEstimate
  rate: RateSnapshot | null
  cache: 'hit' | 'miss' | 'bypass'
  attempts: number
  latencyMs: number
}

export type ProviderOutcome = ProviderSuccess | ProviderFailure

/** A configuration field the Settings UI can render without knowing the vendor. */
export type ProviderConfigField = {
  key: string
  label: string
  kind: 'secret' | 'url' | 'text' | 'number' | 'boolean' | 'select'
  required: boolean
  help: string
  options?: Array<{ value: string; label: string }>
  default?: string | number | boolean
}

/** Persisted per-provider configuration. Secrets live only on the server. */
export type ProviderConfig = {
  enabled: boolean
  /** Lower runs first among providers that can serve a request. */
  priority: number
  /** Non-secret settings, validated against `configFields`. */
  settings: Record<string, string | number | boolean>
  /** Secret values keyed by field; never returned to the browser. */
  secrets: Record<string, string>
  budgets: {
    requestsPerDay: number | null
    /** Estimated spend cap; enforced locally from `usage.estimatedCost`. */
    monthlySpendUsd: number | null
  }
}

export type ProviderCheckResult =
  | { ok: true; detail: string; rate: RateSnapshot | null; latencyMs: number }
  | { ok: false; kind: ProviderFailureKind; detail: string; latencyMs: number }

export type ProviderContext = {
  fetch: typeof fetch
  now: () => number
  /** Records an estimated cost or unit count against the provider's budgets. */
  log: (message: string) => void
}

/**
 * What an adapter implements. Keep adapters stateless: retries, caching,
 * breakers, budgets, and usage live in the registry so every provider gets
 * them for free and tests exercise one implementation.
 */
export interface SearchProvider {
  readonly identity: ProviderIdentity
  readonly capabilities: ProviderCapabilities
  readonly configFields: ProviderConfigField[]
  /** Default config used when the provider has never been configured. */
  defaultConfig(): ProviderConfig
  /** Cheap upstream check that must not spend more than one billable unit. */
  check(config: ProviderConfig, context: ProviderContext): Promise<ProviderCheckResult>
  /**
   * One attempt. The registry handles retry and backoff; an adapter returns a
   * typed failure with `retryable` and `retryAfterMs` instead of retrying.
   */
  search(request: SearchRequest, config: ProviderConfig, context: ProviderContext): Promise<ProviderOutcome>
  /**
   * Estimate the billable cost of a request before it is sent, for budget
   * enforcement. Keyless providers return zero cost with `units: null`.
   */
  estimateUsage(request: SearchRequest, config: ProviderConfig): UsageEstimate
}

/** Sanitized shape returned to the browser; carries no secret values. */
export type ProviderDescription = {
  identity: ProviderIdentity
  capabilities: ProviderCapabilities
  configFields: ProviderConfigField[]
  config: Omit<ProviderConfig, 'secrets'> & { hasSecrets: Record<string, boolean> }
  status: {
    state: 'ready' | 'disabled' | 'needs-credentials' | 'circuit-open' | 'budget-exceeded' | 'unverified'
    detail: string
    lastCheck: (ProviderCheckResult & { at: number }) | null
    circuitOpenUntil: number | null
  }
  usage: {
    today: { requests: number; units: number; estimatedCostUsd: number }
    month: { requests: number; units: number; estimatedCostUsd: number }
    /** Local counters only; the vendor's own accounting is authoritative. */
    accountingNote: string
  }
}

export function unsupportedOption(provider: string, option: string, attempts = 0, latencyMs = 0): ProviderFailure {
  return {
    ok: false,
    provider,
    kind: 'unsupported-option',
    retryable: false,
    retryAfterMs: null,
    status: null,
    detail: `${provider} does not support ${option}`,
    attempts,
    latencyMs,
  }
}

/**
 * Validates a request against declared capabilities before anything leaves
 * the machine. Returns the first unsupported option, or null when the
 * provider can serve the request as written.
 */
export function findUnsupportedOption(request: SearchRequest, capabilities: ProviderCapabilities): string | null {
  if (!capabilities.categories.includes(request.category)) return `category "${request.category}"`
  if (request.freshness && !capabilities.freshness) return 'freshness'
  if (request.dateRange && !capabilities.dateRange) return 'date range'
  if (request.page && request.page > 0) {
    if (capabilities.pagination.kind === 'none') return 'pagination'
    if (capabilities.pagination.kind === 'page' && request.page > capabilities.pagination.maxPage) return `page ${request.page}`
  }
  if (request.language && !capabilities.language) return 'language'
  if (request.region && !capabilities.region) return 'region'
  if (request.safeSearch && request.safeSearch !== 'off' && !capabilities.safeSearch) return 'safe search'
  if (request.engines && request.engines.length > 0 && !capabilities.engineSelection) return 'engine selection'
  if (request.count > capabilities.maxCount) return `count ${request.count} (max ${capabilities.maxCount})`
  return null
}
