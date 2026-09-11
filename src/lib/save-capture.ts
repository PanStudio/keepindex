import { useAppStore, type KnowledgeSource, type ResearchStep, type SavedSource, type Source } from '@/stores/app-store'
import { useSystemStore } from '@/stores/system-store'
import type { CaptureLocalSource, CaptureSavedSource, CaptureTrail, CaptureWebSource, SaveCapture } from '../../shared/library-policy'
import { sourceKey } from '../../shared/library-policy'

function webSource(source: Source): CaptureWebSource {
  return {
    title: source.title,
    url: source.url,
    snippet: source.snippet,
    publishedDate: source.publishedDate,
    engines: source.engines,
    sourceType: source.kind === 'history' || source.sourceType === 'history' ? 'history' : 'web',
    browser: source.browser,
    visitCount: source.visitCount,
    lastVisitedAt: source.lastVisitedAt,
    evidenceKind: source.evidenceKind,
    retrievedAt: source.retrievedAt,
  }
}

function localSource(source: KnowledgeSource | Source): CaptureLocalSource | null {
  const filePath = source.filePath
  if (!filePath) return null
  return {
    filePath,
    fileName: source.fileName ?? filePath.split('/').pop() ?? filePath,
    content: 'content' in source && typeof source.content === 'string' ? source.content : 'snippet' in source ? source.snippet : '',
    startLine: source.startLine,
    endLine: source.endLine,
    resourceId: source.resourceId,
    resourceLabel: source.resourceLabel,
    indexedAt: 'indexedAt' in source ? source.indexedAt : undefined,
    modifiedAt: source.modifiedAt,
    sourceKind: 'sourceKind' in source ? source.sourceKind : undefined,
    extension: source.extension,
  }
}

function savedSource(source: SavedSource): CaptureSavedSource {
  return {
    itemId: source.itemId,
    evidenceId: source.evidenceId ?? undefined,
    type: source.type,
    title: source.title,
    excerpt: source.text.slice(0, 2000),
    url: source.url ?? undefined,
    filePath: source.filePath ?? undefined,
    savedAt: source.savedAt,
  }
}

function summarizeStep(step: ResearchStep): { type: string; summary: string } | null {
  const data = (step.data ?? {}) as Record<string, unknown>
  switch (step.type) {
    case 'plan':
      return { type: 'plan', summary: `Planned ${Array.isArray(data.subQuestions) ? data.subQuestions.length : 0} sub-questions${data.fallback ? ' (deterministic fallback plan)' : ''}` }
    case 'searching':
      return { type: 'search', summary: `${data.gapFill ? 'Gap-fill search' : 'Searched'}: ${String(data.question ?? '')}` }
    case 'reading':
      return { type: 'read', summary: `${String(data.question ?? '')}: ${Number(data.webSources ?? 0)} web and ${Number(data.localSources ?? 0)} local candidates` }
    case 'analysis':
      return { type: 'analysis', summary: `Analysis identified ${Array.isArray(data.gaps) ? data.gaps.length : 0} evidence gaps` }
    case 'warning':
      return { type: 'warning', summary: String(data.message ?? 'Warning') }
    case 'synthesizing':
      return { type: 'synthesis', summary: `Synthesized from ${Number(data.webSources ?? 0)} web and ${Number(data.localSources ?? 0)} local sources (of ${Number(data.webCandidates ?? 0)} and ${Number(data.localCandidates ?? 0)} candidates)` }
    default:
      return null
  }
}

export type CaptureOptions = {
  selection?: SaveCapture['selection']
  /** Individual or grouped source saves. */
  selectedSources?: Array<Source | KnowledgeSource>
  /** Deliberately keep a draft KeepIndex withheld, labelled as failed. */
  failedDraft?: { requestId: string; question: string; mode: 'ai' | 'research' }
}

/**
 * Builds a save capture from what the user is looking at. It records what
 * was displayed and retrieved; the server decides what to keep from the
 * chosen save policy and verifies the answer status against its own record.
 */
export function captureCurrentResult(options: CaptureOptions = {}): SaveCapture | null {
  const state = useAppStore.getState()
  const health = useSystemStore.getState().health
  const runtime = {
    connectionName: health?.aiConnectionName,
    connectionScope: health?.aiConnectionScope,
  }
  const scope = {
    target: state.searchTarget,
    focus: state.focusMode,
    library: state.libraryScope,
    collectionIds: state.collectionScope,
  }

  if (options.failedDraft) {
    return {
      question: options.failedDraft.question,
      mode: options.failedDraft.mode,
      requestId: options.failedDraft.requestId,
      answerMarkdown: '',
      answerStatus: 'failed_draft',
      sources: { web: [], local: [] },
      scope,
      runtime,
      capturedAt: Date.now(),
    }
  }

  if (state.mode === 'search') {
    if (!state.searchResultsQuery || state.searchResults.length === 0) return null
    const results = options.selectedSources?.length ? options.selectedSources as Source[] : state.searchResults
    const web = results.filter((source) => source.url && source.kind !== 'saved' && (!source.kind || source.kind === 'web' || source.kind === 'history')).map(webSource)
    const local = results.map((source) => (source.filePath && source.kind !== 'saved' ? localSource(source) : null)).filter((source): source is CaptureLocalSource => source != null)
    return {
      question: state.searchResultsQuery,
      mode: 'search',
      sources: { web, local },
      selectedSourceKeys: options.selectedSources?.length
        ? [...web.map((source) => sourceKey(source.sourceType === 'history' ? 'history' : 'web', source)), ...local.map((source) => sourceKey('local', source))]
        : undefined,
      scope,
      capturedAt: Date.now(),
    }
  }

  if (state.mode !== 'ai' && state.mode !== 'research') return null
  const research = state.mode === 'research'
  const answer = research ? state.researchReport : state.answer
  const quality = research ? state.researchQuality : state.answerQuality
  const metrics = research ? state.researchMetrics : state.answerMetrics
  const web = (research ? state.researchSources.web : state.sources).map(webSource)
  const local = (research ? state.researchSources.local : state.localSources)
    .map((source) => localSource(source))
    .filter((source): source is CaptureLocalSource => source != null)
  const saved = (research ? state.researchSources.saved ?? [] : state.savedSources).map(savedSource)
  const selected = options.selectedSources ?? []
  const trail: CaptureTrail = research
    ? {
        plan: state.researchPlan,
        steps: state.researchSteps.map(summarizeStep).filter((step): step is { type: string; summary: string } => step != null),
      }
    : {
        phases: state.answerProgress.map((phase) => ({
          phase: phase.phase,
          status: phase.status,
          durationMs: phase.durationMs,
          elapsedMs: phase.elapsedMs,
          detail: phase.detail,
        })),
      }
  const busy = research ? state.isResearching : state.isLoading
  if (!answer.trim() || busy || state.error) return null
  return {
    question: state.query,
    mode: research ? 'research' : 'ai',
    requestId: research ? state.researchRequestId ?? undefined : state.answerRequestId ?? undefined,
    answerMarkdown: answer,
    selection: options.selection,
    // The server re-derives this from its own query record.
    answerStatus: quality?.answerMode === 'extractive' ? 'extractive' : quality ? 'accepted' : 'unverified',
    quality: quality ? { status: quality.status, citationCoveragePct: quality.citationCoveragePct, note: quality.note } : null,
    sources: { web, local, saved },
    selectedSourceKeys: selected.length > 0
      ? selected.map((source) => (source.filePath ? sourceKey('local', source as CaptureLocalSource) : sourceKey((source as Source).kind === 'history' ? 'history' : 'web', source as Source)))
      : undefined,
    trail,
    runtime: {
      ...runtime,
      model: metrics?.model ?? null,
      endToEndMs: metrics?.endToEndMs ?? null,
      timeToFirstTokenMs: metrics?.timeToFirstTokenMs ?? null,
      outputTokens: metrics?.outputTokens ?? null,
    },
    scope,
    capturedAt: Date.now(),
  }
}
