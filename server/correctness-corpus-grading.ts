import type { CorrectnessCorpusCase } from './correctness-corpus'

/** The subset of a persisted source pack that the corpus grades. Local
 * sources keep only their file name: packs never record private paths. */
export type CorpusSourcePack = {
  web: Array<{ title?: string; url?: string; snippet?: string }>
  local: Array<{ fileName?: string; content?: string }>
}

type Expectations = CorrectnessCorpusCase['expectations']

/** Keeps only the graded, path-free fields of a streamed or persisted pack. */
export function toCorpusPack(raw: unknown): CorpusSourcePack {
  const value = (raw ?? {}) as { web?: unknown[]; local?: unknown[] }
  const rows = (items: unknown[] | undefined) => (Array.isArray(items) ? items : []) as Array<Record<string, unknown>>
  const text = (item: Record<string, unknown>, key: string) => typeof item[key] === 'string' ? item[key] as string : undefined
  return {
    web: rows(value.web).map((item) => ({ title: text(item, 'title'), url: text(item, 'url'), snippet: text(item, 'snippet') })),
    local: rows(value.local).map((item) => ({ fileName: text(item, 'fileName'), content: text(item, 'content') })),
  }
}

function matches(pattern: string, value: string): boolean {
  return new RegExp(pattern, 'is').test(value)
}

function sourceEvidence(pack: CorpusSourcePack): string {
  return [
    ...pack.web.flatMap((source) => [source.title ?? '', source.url ?? '', source.snippet ?? '']),
    ...pack.local.flatMap((source) => [source.fileName ?? '', source.content ?? '']),
  ].join('\n')
}

/** Checks that depend only on the evidence pack, so they can be scored
 * without generating or reading an answer. */
export function gradeRetrieval(expectations: Expectations, pack: CorpusSourcePack): string[] {
  const failures: string[] = []
  const totalSources = pack.web.length + pack.local.length
  const webUrls = pack.web.map((source) => source.url ?? '')
  const localNames = pack.local.map((source) => source.fileName ?? '')
  const distinctHosts = new Set(webUrls.flatMap((url) => {
    try { return [new URL(url).hostname.replace(/^www\./, '')] } catch { return [] }
  }))

  if (totalSources < expectations.minSources || totalSources > expectations.maxSources) {
    failures.push(`source count ${totalSources} was outside ${expectations.minSources}..${expectations.maxSources}`)
  }
  if (pack.web.length < expectations.minWebSources) failures.push(`web sources ${pack.web.length} < ${expectations.minWebSources}`)
  if (pack.local.length < expectations.minLocalSources) failures.push(`local sources ${pack.local.length} < ${expectations.minLocalSources}`)
  if (expectations.minDistinctWebHosts != null && distinctHosts.size < expectations.minDistinctWebHosts) {
    failures.push(`distinct web hosts ${distinctHosts.size} < ${expectations.minDistinctWebHosts}`)
  }
  for (const pattern of expectations.requiredWebUrlPatterns ?? []) {
    if (!webUrls.some((url) => matches(pattern, url))) failures.push(`missing required web URL /${pattern}/`)
  }
  for (const fileName of expectations.requiredLocalFileNames ?? []) {
    if (!localNames.includes(fileName)) failures.push(`missing required local file ${fileName}`)
  }
  const evidence = sourceEvidence(pack)
  for (const pattern of expectations.evidencePatterns ?? []) {
    if (!matches(pattern, evidence)) failures.push(`source evidence missed /${pattern}/`)
  }
  return failures
}

export type CorpusAnswerRecord = {
  outcome: string
  answerText: string
  citationIds: string[]
  error: string | null
  grounding: { status: string; citationCoveragePct: number; invalidCitations: string[] } | null
}

/** Checks on the generated answer, its grounding record and its stream. */
export function gradeAnswer(
  expectations: Expectations,
  record: CorpusAnswerRecord,
  eventTypes: ReadonlySet<string>,
  planCount: number | null,
): string[] {
  const failures: string[] = []
  if (record.outcome !== 'succeeded') failures.push(`outcome was ${record.outcome}${record.error ? `: ${record.error}` : ''}`)
  if (!record.answerText.trim()) failures.push('answer was empty')
  for (const pattern of expectations.answerPatterns) {
    if (!matches(pattern, record.answerText)) failures.push(`answer missed /${pattern}/`)
  }
  for (const pattern of expectations.forbiddenAnswerPatterns ?? []) {
    if (matches(pattern, record.answerText)) failures.push(`answer matched forbidden /${pattern}/`)
  }
  for (const eventType of expectations.requiredEventTypes) {
    if (!eventTypes.has(eventType)) failures.push(`stream missed ${eventType} event`)
  }
  if (!record.grounding) {
    failures.push('grounding assessment missing')
  } else {
    if (record.grounding.invalidCitations.length > 0) {
      failures.push(`invalid citations: ${record.grounding.invalidCitations.join(', ')}`)
    }
    if (record.grounding.citationCoveragePct < expectations.minCitationCoveragePct) {
      failures.push(`citation coverage ${record.grounding.citationCoveragePct}% < ${expectations.minCitationCoveragePct}%`)
    }
    if (record.grounding.status !== expectations.requiredGroundingStatus) {
      failures.push(`grounding was ${record.grounding.status}, expected ${expectations.requiredGroundingStatus}`)
    }
  }
  if (record.citationIds.length === 0) failures.push('answer contained no recognized citations')
  if (expectations.planQuestionRange) {
    const [minimum, maximum] = expectations.planQuestionRange
    if (planCount == null || planCount < minimum || planCount > maximum) {
      failures.push(`research plan questions ${planCount ?? 'missing'} outside ${minimum}..${maximum}`)
    }
  }
  return failures
}

/** Saved packs contain private local excerpts, so they never go inside the
 * repository. Both paths must already be resolved through realpath. */
export function isInsideDirectory(candidate: string, directory: string): boolean {
  const normalize = (path: string) => path.replace(/\/+$/, '')
  const child = normalize(candidate)
  const parent = normalize(directory)
  return child === parent || child.startsWith(`${parent}/`)
}

/** The real location a not-yet-created directory would have: the realpath of
 * its nearest existing ancestor joined with the remaining segments. */
export function resolveRealTarget(
  target: string,
  realpath: (path: string) => string,
  exists: (path: string) => boolean,
): string {
  const parts: string[] = []
  let current = target.replace(/\/+$/, '') || '/'
  while (!exists(current)) {
    const slash = current.lastIndexOf('/')
    if (slash <= 0) return target
    parts.unshift(current.slice(slash + 1))
    current = current.slice(0, slash)
  }
  return [realpath(current), ...parts].join('/')
}

export type RetrievalTally = Record<string, { runs: number; passed: number; failures: Record<string, number> }>

/** Per-case pass counts across saved runs, with failures grouped by kind. */
export function tallyRetrieval(entries: ReadonlyArray<{ id: string; failures: string[] }>): RetrievalTally {
  const tally: RetrievalTally = {}
  for (const entry of entries) {
    const row = tally[entry.id] ??= { runs: 0, passed: 0, failures: {} }
    row.runs += 1
    if (entry.failures.length === 0) row.passed += 1
    for (const failure of entry.failures) {
      const kind = failure.replace(/\d+/g, 'N')
      row.failures[kind] = (row.failures[kind] ?? 0) + 1
    }
  }
  return tally
}
