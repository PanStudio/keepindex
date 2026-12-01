/**
 * Save policy shared by the browser (preview) and the server (enforcement).
 *
 * A save is planned from a capture of the rendered answer and an explicit set
 * of components. The plan is exactly what gets persisted, exported, indexed
 * for recall, and later sent to inference. Excluding a component removes its
 * payload; it is never a display-only toggle. The server recomputes the plan
 * from the request and ignores any client-computed result.
 */

export type SavePreset = 'complete' | 'selection' | 'prose' | 'links' | 'local-pointers' | 'evidence' | 'trail' | 'custom'

export type SaveComponents = {
  /** Answer text to keep: the full answer, the selected passage, or none. */
  answer: 'full' | 'selection' | 'none'
  /** Keep citation markers and the claim-to-source graph. */
  citations: boolean
  /** Supporting text excerpts to keep. */
  excerpts: 'cited' | 'all' | 'none'
  /** Web and browser-history source URLs with their metadata. */
  links: boolean
  /** Local file references (path, root, line range). Never file contents. */
  localPointers: boolean
  /** The observable research record: plan, phases, providers, counts. */
  trail: boolean
  /** Model identity, endpoint location, and measured timings. */
  runtime: boolean
  /** Full fetched text for sources where KeepIndex actually fetched a page. */
  snapshots: boolean
}

export type SaveKind = 'answer' | 'research' | 'search' | 'passage' | 'source' | 'sources' | 'note'
export type AnswerStatus = 'accepted' | 'extractive' | 'unverified' | 'failed_draft' | 'legacy' | 'none'

export const SAVE_PRESETS: Record<Exclude<SavePreset, 'custom'>, { label: string; description: string; components: SaveComponents }> = {
  complete: {
    label: 'Complete response',
    description: 'Answer, citations, supporting excerpts, source links, local pointers, and the research record.',
    components: { answer: 'full', citations: true, excerpts: 'cited', links: true, localPointers: true, trail: true, runtime: true, snapshots: false },
  },
  selection: {
    label: 'Selected passage',
    description: 'The selected answer text with the sources it cites.',
    components: { answer: 'selection', citations: true, excerpts: 'cited', links: true, localPointers: true, trail: false, runtime: false, snapshots: false },
  },
  prose: {
    label: 'Prose only',
    description: 'Answer text without citations, links, or source text.',
    components: { answer: 'full', citations: false, excerpts: 'none', links: false, localPointers: false, trail: false, runtime: false, snapshots: false },
  },
  links: {
    label: 'Links only',
    description: 'Source URLs and titles. No answer and no source text.',
    components: { answer: 'none', citations: false, excerpts: 'none', links: true, localPointers: false, trail: false, runtime: false, snapshots: false },
  },
  'local-pointers': {
    label: 'Local pointers only',
    description: 'References to your local files. No file contents are copied.',
    components: { answer: 'none', citations: false, excerpts: 'none', links: false, localPointers: true, trail: false, runtime: false, snapshots: false },
  },
  evidence: {
    label: 'Evidence only',
    description: 'What the sources said, with attribution. No AI answer.',
    components: { answer: 'none', citations: false, excerpts: 'all', links: true, localPointers: true, trail: false, runtime: false, snapshots: false },
  },
  trail: {
    label: 'Research trail',
    description: 'Queries, providers, selection counts, and which claims cited which sources.',
    components: { answer: 'none', citations: true, excerpts: 'none', links: true, localPointers: true, trail: true, runtime: true, snapshots: false },
  },
}

export type CaptureWebSource = {
  title: string
  url: string
  snippet: string
  publishedDate?: string
  engines?: string[]
  sourceType?: 'web' | 'history'
  browser?: string
  visitCount?: number
  lastVisitedAt?: number
  /** 'fetched' when KeepIndex read the page itself; 'snippet' for search-engine text. */
  evidenceKind?: 'fetched' | 'snippet'
  retrievedAt?: number
  /** Full fetched text, present only when a page was actually fetched. */
  snapshotText?: string
}

export type CaptureLocalSource = {
  filePath: string
  fileName: string
  content: string
  startLine?: number
  endLine?: number
  resourceId?: string
  resourceLabel?: string
  indexedAt?: number
  modifiedAt?: number
  sourceKind?: string
  extension?: string
}

export type SavedRecallType = 'saved-excerpt' | 'saved-note' | 'saved-answer'

export type CaptureSavedSource = {
  itemId: string
  evidenceId?: string
  type: SavedRecallType
  title: string
  excerpt: string
  url?: string
  filePath?: string
  savedAt?: number
}

export type CaptureTrail = {
  phases?: Array<{ phase: string; status: string; durationMs: number; elapsedMs: number; detail?: Record<string, string | number | boolean | null> }>
  plan?: string[]
  steps?: Array<{ type: string; summary: string }>
}

export type SaveCapture = {
  question: string
  mode: 'ai' | 'research' | 'search' | 'chat'
  requestId?: string
  answerMarkdown?: string
  selection?: { markdown: string; text: string; partial: boolean; blockCount: number }
  answerStatus?: Exclude<AnswerStatus, 'legacy' | 'none'>
  quality?: { status?: string; citationCoveragePct?: number; note?: string } | null
  sources: { web: CaptureWebSource[]; local: CaptureLocalSource[]; saved?: CaptureSavedSource[] }
  /** Restricts evidence to these source keys (individual or grouped source saves). */
  selectedSourceKeys?: string[]
  trail?: CaptureTrail
  runtime?: {
    model?: string | null
    connectionName?: string
    connectionScope?: 'local' | 'remote'
    endToEndMs?: number | null
    timeToFirstTokenMs?: number | null
    outputTokens?: number | null
  }
  scope?: { target?: string; focus?: string; library?: string; collectionIds?: string[] }
  capturedAt: number
}

export type PlannedEvidence = {
  key: string
  sourceKind: 'web' | 'history' | 'local'
  label: string
  role: 'cited' | 'retrieved' | 'selected'
  retainExcerpt: boolean
  retainSnapshot: boolean
  url?: string
  title: string
  filePath?: string
  resourceLabel?: string
  startLine?: number
  endLine?: number
  publishedDate?: string
  sourceModifiedAt?: number
  retrievedAt?: number
  indexedAt?: number
  engines?: string[]
  excerpt?: string
  excerptKind: 'snippet' | 'fetched' | 'indexed-passage' | 'none'
  snapshot?: string
}

export type SaveOmission = { field: string; reason: string }

export type SavePlan = {
  body: { markdown: string; kind: 'answer' | 'report' | 'selection' | 'prose' | 'search-snapshot' | 'none'; citationStyle: 'retained' | 'stripped' | 'none'; partial: boolean }
  evidence: PlannedEvidence[]
  citations: Array<{ claimIndex: number; labels: string[] }>
  savedReferences: Array<{ itemId: string; label: string }>
  trail: CaptureTrail | null
  runtime: SaveCapture['runtime'] | null
  omissions: SaveOmission[]
  effects: string[]
  approxBytes: number
  answerStatus: AnswerStatus
  authority: 'generated' | 'user' | 'source' | 'mixed'
}

/**
 * Citation groups in the forms models emit: [2], [L3], [S1], [2, 3], [L1, 2].
 * A group's leading namespace carries across bare members, so [L1, 2] is
 * L1 and L2. Kept identical to the server's grounding pattern.
 */
export const CITATION_GROUP_PATTERN = /\[\s*([LS]?\d+(?:\s*[,;]\s*[LS]?\d+)*)\s*[,;]?\s*\]/gi

export function parseCitationGroup(group: string): string[] {
  return group.split(';').map((clause) => clause.trim()).filter(Boolean).flatMap((clause) => {
    const members = clause.split(',').map((member) => member.trim().toUpperCase()).filter(Boolean)
    const prefix = /^[LS]/.test(members[0] ?? '') ? members[0][0] : ''
    return members.map((member) => (prefix && !/^[LS]/.test(member) ? `${prefix}${member}` : member))
  })
}

export function extractCitationLabels(text: string): string[] {
  const labels: string[] = []
  for (const match of text.matchAll(CITATION_GROUP_PATTERN)) labels.push(...parseCitationGroup(match[1]))
  return labels
}

/**
 * Rewrites citation groups to keep only `keep` labels. Groups that lose every
 * member are removed with their leading space, so no orphaned or empty
 * brackets remain. Code spans and fences are left untouched.
 */
export function rewriteCitations(markdown: string, keep: (label: string) => boolean): string {
  return mapCitations(markdown, (label) => (keep(label) ? label : null))
}

/**
 * Maps every citation label through `map`; a null result drops that label.
 * Fenced and inline code are never touched, so `matrix[3]` stays intact.
 */
export function mapCitations(markdown: string, map: (label: string) => string | null): string {
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]*`)/g)
  return segments.map((segment, index) => {
    if (index % 2 === 1) return segment
    return segment
      .replace(/(\s?)\[\s*([LS]?\d+(?:\s*[,;]\s*[LS]?\d+)*)\s*[,;]?\s*\]/gi, (_match, space: string, group: string) => {
        const kept = parseCitationGroup(group).map(map).filter((label): label is string => Boolean(label))
        return kept.length > 0 ? `${space}[${kept.join(', ')}]` : ''
      })
      .replace(/[ \t]+([.,;:!?])/g, '$1')
  }).join('')
}

export function sourceKey(kind: 'web' | 'history' | 'local', source: { url?: string; filePath?: string; startLine?: number; endLine?: number }): string {
  return kind === 'local'
    ? `local:${source.filePath}:${source.startLine ?? 0}:${source.endLine ?? 0}`
    : `url:${source.url ?? ''}`
}

/** Claim segments for the citation graph: sentences, list items, and table rows. */
export function splitClaims(markdown: string): string[] {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/(?<=[.!?])\s+(?![LS]?\d+\])|\n{2,}|\n(?=\s*(?:[-*+]|\d+[.)])\s)|\n(?=\s*\|)/)
    .map((segment) => segment.trim())
    .filter((segment) => /[a-z0-9]/i.test(segment.replace(CITATION_GROUP_PATTERN, '')))
}

const MAX_SAVED_SOURCES = 40
const MAX_EXCERPT_CHARS = 6000
const MAX_SNAPSHOT_CHARS = 200_000

function normalizeComponents(input: Partial<SaveComponents> | undefined, preset: SavePreset): SaveComponents {
  const base = preset === 'custom' ? SAVE_PRESETS.complete.components : SAVE_PRESETS[preset].components
  const merged = { ...base, ...(input ?? {}) }
  return {
    answer: merged.answer === 'selection' || merged.answer === 'none' ? merged.answer : 'full',
    citations: merged.citations === true,
    excerpts: merged.excerpts === 'all' || merged.excerpts === 'none' ? merged.excerpts : 'cited',
    links: merged.links === true,
    localPointers: merged.localPointers === true,
    trail: merged.trail === true,
    runtime: merged.runtime === true,
    snapshots: merged.snapshots === true,
  }
}

export function resolveComponents(preset: SavePreset, components?: Partial<SaveComponents>): SaveComponents {
  return normalizeComponents(preset === 'custom' ? components : { ...components }, preset)
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function planSave(capture: SaveCapture, preset: SavePreset, requested?: Partial<SaveComponents>, kind: SaveKind = 'answer'): SavePlan {
  const components = resolveComponents(preset, requested)
  const omissions: SaveOmission[] = []
  const effects: string[] = []

  // Body -------------------------------------------------------------------
  let markdown = ''
  let bodyKind: SavePlan['body']['kind'] = 'none'
  let partial = false
  if (components.answer === 'selection') {
    markdown = capture.selection?.markdown ?? ''
    bodyKind = 'selection'
    partial = capture.selection?.partial === true
    if (!markdown) omissions.push({ field: 'selection', reason: 'No passage was selected.' })
  } else if (components.answer === 'full') {
    markdown = capture.answerMarkdown ?? ''
    bodyKind = capture.mode === 'research' ? 'report' : capture.mode === 'search' ? 'search-snapshot' : 'answer'
    if (!markdown && capture.mode !== 'search') omissions.push({ field: 'answer', reason: 'No answer text was available to save.' })
  } else if (capture.answerMarkdown) {
    omissions.push({ field: 'answer', reason: 'Excluded by your save choice.' })
  }
  if (!markdown) bodyKind = 'none'

  // Candidate sources, labelled as the answer cited them -----------------------
  type Candidate = { key: string; label: string; sourceKind: 'web' | 'history' | 'local'; web?: CaptureWebSource; local?: CaptureLocalSource }
  const candidates: Candidate[] = [
    ...capture.sources.web.map((web, index) => ({
      key: sourceKey(web.sourceType === 'history' ? 'history' : 'web', web),
      label: String(index + 1),
      sourceKind: web.sourceType === 'history' ? 'history' as const : 'web' as const,
      web,
    })),
    ...capture.sources.local.map((local, index) => ({
      key: sourceKey('local', local),
      label: `L${index + 1}`,
      sourceKind: 'local' as const,
      local,
    })),
  ]
  const selectedKeys = capture.selectedSourceKeys?.length ? new Set(capture.selectedSourceKeys) : null
  const citedLabels = new Set(extractCitationLabels(markdown || (components.citations ? capture.answerMarkdown ?? '' : '')))
  const savedLabels = (capture.sources.saved ?? []).map((saved, index) => ({ itemId: saved.itemId, label: `S${index + 1}` }))

  const includedByKind = (candidate: Candidate, retainExcerpt: boolean): boolean => {
    if (candidate.sourceKind === 'local') return components.localPointers || retainExcerpt
    return components.links || retainExcerpt
  }

  const evidence: PlannedEvidence[] = []
  let attributionOnly = 0
  for (const candidate of candidates) {
    if (selectedKeys && !selectedKeys.has(candidate.key)) continue
    const cited = citedLabels.has(candidate.label)
    // A selection keeps only the provenance its own text cites. A complete
    // save also records uncited retrieved sources, as metadata only.
    if (components.answer === 'selection' && !cited && !selectedKeys) continue
    const role: PlannedEvidence['role'] = selectedKeys ? 'selected' : cited ? 'cited' : 'retrieved'
    const retainExcerpt = components.excerpts === 'all' || (components.excerpts === 'cited' && (cited || role === 'selected'))
    if (!includedByKind(candidate, retainExcerpt)) continue
    if (retainExcerpt && ((candidate.sourceKind === 'local' && !components.localPointers) || (candidate.sourceKind !== 'local' && !components.links))) {
      attributionOnly += 1
    }
    if (evidence.length >= MAX_SAVED_SOURCES) {
      omissions.push({ field: 'sources', reason: `Only the first ${MAX_SAVED_SOURCES} sources are kept.` })
      break
    }
    if (candidate.web) {
      const web = candidate.web
      const fetched = web.evidenceKind === 'fetched'
      const snapshotAvailable = fetched && typeof web.snapshotText === 'string' && web.snapshotText.length > 0
      evidence.push({
        key: candidate.key,
        sourceKind: candidate.sourceKind,
        label: candidate.label,
        role,
        retainExcerpt: retainExcerpt && web.snippet.trim().length > 0,
        retainSnapshot: components.snapshots && snapshotAvailable,
        url: web.url,
        title: web.title || web.url,
        publishedDate: web.publishedDate,
        retrievedAt: web.retrievedAt ?? capture.capturedAt,
        engines: web.engines,
        excerpt: retainExcerpt ? web.snippet.slice(0, MAX_EXCERPT_CHARS) : undefined,
        excerptKind: retainExcerpt ? (fetched ? 'fetched' : 'snippet') : 'none',
        snapshot: components.snapshots && snapshotAvailable ? web.snapshotText!.slice(0, MAX_SNAPSHOT_CHARS) : undefined,
      })
    } else if (candidate.local) {
      const local = candidate.local
      evidence.push({
        key: candidate.key,
        sourceKind: 'local',
        label: candidate.label,
        role,
        retainExcerpt: retainExcerpt && local.content.trim().length > 0,
        retainSnapshot: false,
        title: local.fileName,
        filePath: local.filePath,
        resourceLabel: local.resourceLabel,
        startLine: local.startLine,
        endLine: local.endLine,
        sourceModifiedAt: local.modifiedAt,
        indexedAt: local.indexedAt,
        excerpt: retainExcerpt ? local.content.slice(0, MAX_EXCERPT_CHARS) : undefined,
        excerptKind: retainExcerpt ? 'indexed-passage' : 'none',
      })
    }
  }
  if (components.snapshots && !evidence.some((item) => item.retainSnapshot)) {
    omissions.push({ field: 'snapshots', reason: 'No full page text was fetched for these sources; only excerpts were retrieved.' })
  }
  if (attributionOnly > 0) {
    omissions.push({ field: 'attribution', reason: `${plural(attributionOnly, 'excerpt')} keep their source title and location so they stay attributable.` })
  }

  // Citations: keep markers only when their source is retained ---------------
  const retainedLabels = new Set(evidence.map((item) => item.label))
  const retainedSaved = components.citations ? savedLabels.filter((saved) => citedLabels.has(saved.label)) : []
  const retainedSavedLabels = new Set(retainedSaved.map((saved) => saved.label))
  let citationStyle: SavePlan['body']['citationStyle'] = markdown ? 'retained' : 'none'
  if (markdown) {
    if (!components.citations) {
      const had = extractCitationLabels(markdown).length > 0
      markdown = rewriteCitations(markdown, () => false)
      citationStyle = 'stripped'
      if (had) effects.push('Citation markers removed because citations were not kept.')
    } else {
      const before = extractCitationLabels(markdown)
      markdown = rewriteCitations(markdown, (label) => retainedLabels.has(label) || retainedSavedLabels.has(label))
      const after = extractCitationLabels(markdown)
      if (after.length === 0 && before.length > 0) citationStyle = 'stripped'
      if (after.length < before.length) {
        omissions.push({ field: 'citations', reason: 'Markers for sources you did not keep were removed so none point at missing evidence.' })
      }
    }
  }

  const graphSource = components.citations ? (markdown || capture.answerMarkdown || '') : ''
  const citations = components.citations
    ? splitClaims(graphSource)
        .map((claim, claimIndex) => ({
          claimIndex,
          labels: Array.from(new Set(extractCitationLabels(claim))).filter((label) => retainedLabels.has(label) || retainedSavedLabels.has(label)),
        }))
        .filter((claim) => claim.labels.length > 0)
    : []
  if (components.citations && !markdown && citations.length > 0) {
    omissions.push({ field: 'claim text', reason: 'Claim text omitted; the citation graph keeps claim positions and their sources.' })
  }

  // Trail and runtime ----------------------------------------------------------
  const trail = components.trail ? sanitizeTrail(capture.trail) : null
  if (components.trail && (!trail || ((trail.phases?.length ?? 0) === 0 && (trail.plan?.length ?? 0) === 0 && (trail.steps?.length ?? 0) === 0))) {
    omissions.push({ field: 'research trail', reason: 'No observable research steps were recorded for this result.' })
  }
  if (components.trail) {
    omissions.push({ field: 'rejected candidates', reason: 'Per-candidate exclusion reasons are not recorded; only selection counts are.' })
  }
  const runtime = components.runtime ? { ...(capture.runtime ?? {}) } : null
  if (components.runtime && !capture.runtime?.model) omissions.push({ field: 'model', reason: 'The model identity was not reported for this result.' })

  // Status and authority ---------------------------------------------------------
  const answerStatus: AnswerStatus = kind === 'note'
    ? 'none'
    : bodyKind === 'none' ? 'none' : capture.answerStatus ?? 'unverified'
  const authority: SavePlan['authority'] = kind === 'note'
    ? 'user'
    : bodyKind === 'none' ? 'source' : evidence.some((item) => item.retainExcerpt) ? 'mixed' : 'generated'

  // Effects ------------------------------------------------------------------------
  const excerpts = evidence.filter((item) => item.retainExcerpt).length
  const pointersOnly = evidence.filter((item) => item.sourceKind === 'local' && !item.retainExcerpt).length
  const linksOnly = evidence.filter((item) => item.sourceKind !== 'local' && !item.retainExcerpt).length
  if (excerpts > 0) effects.push(`Works offline with ${plural(excerpts, 'saved excerpt')}.`)
  if (pointersOnly > 0) effects.push(`${plural(pointersOnly, 'local pointer')} only: the file must still exist to reopen it.`)
  if (linksOnly > 0) effects.push(`${plural(linksOnly, 'link')} without source text.`)
  if (markdown && evidence.length === 0) effects.push('Saved prose only: no evidence is retained, so it cannot support facts on its own.')
  if (partial) effects.push('Selection widened to whole paragraphs; surrounding context may change its meaning.')
  if (answerStatus === 'failed_draft') effects.push('Kept as a failed draft: never used as factual evidence.')
  if (evidence.some((item) => item.retainSnapshot)) effects.push('Includes full fetched page text.')

  const approxBytes = markdown.length +
    evidence.reduce((total, item) => total + (item.excerpt?.length ?? 0) + (item.snapshot?.length ?? 0) + item.title.length + (item.url?.length ?? item.filePath?.length ?? 0) + 120, 0) +
    (trail ? JSON.stringify(trail).length : 0) +
    (runtime ? JSON.stringify(runtime).length : 0) +
    capture.question.length + 400

  return {
    body: { markdown, kind: bodyKind, citationStyle, partial },
    evidence,
    citations,
    savedReferences: retainedSaved,
    trail,
    runtime,
    omissions,
    effects,
    approxBytes,
    answerStatus,
    authority,
  }
}

function sanitizeTrail(trail: CaptureTrail | undefined): CaptureTrail | null {
  if (!trail) return null
  const detailValue = (value: unknown) =>
    typeof value === 'number' || typeof value === 'boolean' || value === null ? value : typeof value === 'string' ? value.slice(0, 160) : null
  return {
    phases: (trail.phases ?? []).slice(0, 40).map((phase) => ({
      phase: String(phase.phase).slice(0, 60),
      status: String(phase.status).slice(0, 20),
      durationMs: Number(phase.durationMs) || 0,
      elapsedMs: Number(phase.elapsedMs) || 0,
      detail: Object.fromEntries(Object.entries(phase.detail ?? {}).slice(0, 12).map(([key, value]) => [key.slice(0, 40), detailValue(value)])),
    })),
    plan: (trail.plan ?? []).slice(0, 12).map((step) => String(step).slice(0, 400)),
    steps: (trail.steps ?? []).slice(0, 60).map((step) => ({ type: String(step.type).slice(0, 30), summary: String(step.summary).slice(0, 400) })),
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
