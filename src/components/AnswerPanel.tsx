import { useCallback, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import { useAppStore } from '@/stores/app-store'
import { useChatHistoryStore } from '@/stores/chat-history-store'
import { useJourneyStore } from '@/stores/journey-store'
import { useLibraryStore } from '@/stores/library-store'
import { useSessionStore } from '@/stores/session-store'
import { useSystemStore } from '@/stores/system-store'
import { KeyTakeaways } from '@/components/KeyTakeaways'
import { AnswerRefinements } from '@/components/AnswerRefinements'
import { SaveDialog } from '@/components/SaveDialog'
import { SaveMenu } from '@/components/SaveMenu'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { Activity, AlertTriangle, Archive, Check, CheckCircle2, Copy, GitBranchPlus, Highlighter, Loader2, MessageSquare, Pencil, Pin, PinOff } from 'lucide-react'
import { ThinkingVisualizer } from '@/components/ThinkingVisualizer'
import { QueryVitals } from '@/components/QueryVitals'
import { useSettingsStore } from '@/stores/settings-store'
import { cn, createId } from '@/lib/utils'
import { markdownComponents, remarkCitations } from '@/lib/markdown-components'
import { captureCurrentResult } from '@/lib/save-capture'
import { captureMarkdownSelection } from '@/lib/selection-markdown'
import type { SaveCapture } from '../../shared/library-policy'
// katex CSS imported in index.css

/** Where the selected AI endpoint actually runs, never assumed local. */
export function AiLocationLabel() {
  const health = useSystemStore((state) => state.health)
  const scope = health?.aiConnectionScope
  const name = health?.aiConnectionName
  if (!scope) return <span>Selected AI endpoint</span>
  return (
    <span title={scope === 'remote' ? 'Prompts and retrieved excerpts were sent to this remote endpoint.' : 'Inference ran on an endpoint on this computer.'}>
      {scope === 'remote' ? 'Remote AI' : 'Local AI'}{name ? ` · ${name}` : ''}
    </span>
  )
}

function AnswerMetadataBar() {
  const sources = useAppStore((s) => s.sources)
  const localSources = useAppStore((s) => s.localSources)
  const savedSources = useAppStore((s) => s.savedSources)
  const answer = useAppStore((s) => s.answer)
  const isLoading = useAppStore((s) => s.isLoading)
  const answerStartTime = useAppStore((s) => s.answerStartTime)
  const answerMetrics = useAppStore((s) => s.answerMetrics)
  const answerQuality = useAppStore((s) => s.answerQuality)
  const error = useAppStore((s) => s.error)

  const scrollToSources = () => {
    const panel = document.querySelector('[data-panel="sources"]')
    if (panel) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' })
      ;(panel as HTMLElement).scrollTo?.({ top: 0, behavior: 'smooth' })
    }
  }

  let status: 'thinking' | 'writing' | 'done' | 'rejected' | 'unverified' = error ? 'rejected' : answerQuality ? 'done' : 'unverified'
  if (isLoading) {
    status = sources.length > 0 || localSources.length > 0 || savedSources.length > 0 ? 'writing' : 'thinking'
  }

  const totalSources = sources.length + localSources.length + savedSources.length
  const wordCount = answer.trim().split(/\s+/).filter(Boolean).length
  const timeTaken = answerStartTime && !isLoading ? Math.round((Date.now() - answerStartTime) / 1000) : null

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-green-500" />
          {answerQuality?.answerMode === 'extractive' ? 'Quoted from sources' : <AiLocationLabel />}
        </span>
        <button type="button" onClick={scrollToSources} className="hover:text-foreground transition-colors">
          {totalSources} source{totalSources !== 1 ? 's' : ''}
          {localSources.length > 0 && <span className="ml-1 font-mono text-emerald-600 dark:text-emerald-400">({localSources.length} local)</span>}
          {savedSources.length > 0 && <span className="ml-1 font-mono text-[oklch(0.52_0.15_300)] dark:text-[oklch(0.78_0.12_300)]">({savedSources.length} saved)</span>}
        </button>
        <span className="flex items-center gap-1.5">
          {status === 'thinking' && <><Loader2 className="size-3 animate-spin" /> Retrieving…</>}
          {status === 'writing' && <><Pencil className="size-3" /> Drafting · not yet checked</>}
          {status === 'unverified' && <span>Citations not checked</span>}
          {status === 'rejected' && <span className="text-destructive">Answer withheld</span>}
          {status === 'done' && (
            <span className="flex items-center gap-1.5" title="Each citation points to a supplied source, and literal checks passed. KeepIndex did not check that the sources answer your question.">
              <Check className="size-3" /> Citations checked
            </span>
          )}
        </span>
        {status === 'done' && answerQuality && (
          <span title="Share of claim sentences that carry a citation to the supplied sources. Coverage is not the same as factual support.">
            Citations on {answerQuality.citationCoveragePct}% of claims
          </span>
        )}
        {!isLoading && answer && (
          <>
            <span>{wordCount} words</span>
            {timeTaken != null && <span>{timeTaken}s</span>}
          </>
        )}
      </div>
      {!!answerQuality?.priorAnswerOnlyClaims && (
        <p className="flex items-start gap-1.5 rounded-lg border border-[oklch(0.68_0.13_75/0.35)] bg-[oklch(0.68_0.13_75/0.06)] px-2.5 py-1.5 text-[11px]">
          <AlertTriangle className="mt-0.5 size-3 shrink-0 text-[oklch(0.68_0.13_75)]" />
          {answerQuality.note}
        </p>
      )}
      <QueryVitals metrics={answerMetrics} quality={answerQuality} onlyLocalSources={localSources.length > 0 && localSources.length === totalSources} />
    </div>
  )
}

function AnswerHeaderActions() {
  const answer = useAppStore((s) => s.answer)
  const query = useAppStore((s) => s.query)
  const mode = useAppStore((s) => s.mode)
  const isLoading = useAppStore((s) => s.isLoading)
  const error = useAppStore((s) => s.error)
  const setMode = useAppStore((s) => s.setMode)
  const pinnedResult = useAppStore((s) => s.pinnedResult)
  const pinCurrentResult = useAppStore((s) => s.pinCurrentResult)
  const clearPinnedResult = useAppStore((s) => s.clearPinnedResult)
  const versionTarget = useAppStore((s) => s.versionTarget)
  const setVersionTarget = useAppStore((s) => s.setVersionTarget)
  const addVersionFromCapture = useLibraryStore((s) => s.addVersionFromCapture)
  const [copySuccess, setCopySuccess] = useState(false)

  const handleCopy = () => {
    if (!answer) return
    navigator.clipboard.writeText(answer)
    setCopySuccess(true)
    setTimeout(() => setCopySuccess(false), 2000)
  }

  const handleDiscussInChat = () => {
    if (!query || !answer) return
    const { newConversation, saveConversation } = useChatHistoryStore.getState()
    newConversation()
    const messages = [
      { id: createId(), role: 'user' as const, content: query },
      { id: createId(), role: 'assistant' as const, content: answer },
    ]
    useAppStore.setState({ chatMessages: messages })
    saveConversation(messages)
    useJourneyStore.getState().addNode({
      mode: 'chat',
      action: 'handoff_to_chat',
      query,
      answer,
      metadata: { fromMode: 'ai' },
    })
    useSessionStore.getState().setLastSession({
      query,
      mode: 'chat',
      focusMode: useAppStore.getState().focusMode,
    })
    setMode('chat')
  }

  const complete = !!query && !!answer && !isLoading && !error
  const canDiscuss = complete && mode === 'ai'
  const canPin = complete && mode === 'ai'
  const isPinned = pinnedResult != null && pinnedResult.mode === 'ai' && pinnedResult.query === query && pinnedResult.answer === answer

  return (
    <div className="flex flex-wrap items-center gap-1">
      {versionTarget && complete && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 text-xs"
          title="Keeps the earlier saved version unchanged"
          onClick={() => {
            const capture = captureCurrentResult()
            if (!capture) return
            void addVersionFromCapture(versionTarget.itemId, { capture, preset: 'complete' }).then((outcome) => {
              if (outcome.status === 'saved') setVersionTarget(null)
            })
          }}
        >
          <GitBranchPlus className="size-3.5" /> Add as new version of “{versionTarget.title.slice(0, 32)}”
        </Button>
      )}
      <SaveMenu kind="answer" captureFactory={() => captureCurrentResult()} disabled={!complete} />
      <Button variant="ghost" size="icon-xs" onClick={handleCopy} disabled={!complete} title="Copy answer" aria-label="Copy answer">
        {copySuccess ? <Check className="size-4 text-primary" /> : <Copy className="size-4" />}
      </Button>
      {canDiscuss && (
        <Button variant="ghost" size="icon-xs" onClick={handleDiscussInChat} title="Discuss this answer in chat" aria-label="Discuss this answer in chat">
          <MessageSquare className="size-4" />
        </Button>
      )}
      {canPin && (
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => (isPinned ? clearPinnedResult() : pinCurrentResult())}
          title={isPinned ? 'Unpin' : 'Pin this answer'}
          aria-label={isPinned ? 'Unpin answer' : 'Pin answer'}
          className={cn(isPinned && 'text-primary')}
        >
          {isPinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
        </Button>
      )}
    </div>
  )
}

/** Resolves [n], [Ln], and [Sn] against the current pack. */
export function openCitation(raw: string, packs: {
  web: ReturnType<typeof useAppStore.getState>['sources']
  local: ReturnType<typeof useAppStore.getState>['localSources']
  saved: ReturnType<typeof useAppStore.getState>['savedSources']
}) {
  const { setSourcePreview } = useAppStore.getState()
  const namespace = raw[0] === 'L' || raw[0] === 'S' ? raw[0] : ''
  const n = parseInt(namespace ? raw.slice(1) : raw, 10)
  if (!Number.isFinite(n) || n < 1 || n > 99) return
  const index = n - 1
  if (namespace === 'L') {
    if (index < packs.local.length) setSourcePreview({ type: 'local', index, source: packs.local[index] })
  } else if (namespace === 'S') {
    if (index < packs.saved.length) setSourcePreview({ type: 'saved', index, source: packs.saved[index] })
  } else if (index < packs.web.length) {
    setSourcePreview({ type: 'web', index, source: packs.web[index] })
  }
}

function handleCitationClick(e: React.MouseEvent) {
  const target = (e.target as HTMLElement).closest('[data-citation]')
  const raw = target?.getAttribute('data-citation')
  if (!raw) return
  const { sources, localSources, savedSources } = useAppStore.getState()
  openCitation(raw, { web: sources, local: localSources, saved: savedSources })
}

const PHASE_LABELS: Record<string, string> = {
  request_accepted: 'Request accepted',
  request_setup: 'Settings resolved',
  query_record_start: 'Evidence ledger opened',
  knowledge_load: 'Local index ready',
  query_planning: 'Retrieval plan ready',
  local_retrieval: 'Local knowledge searched',
  saved_retrieval: 'Collections searched',
  embedding_rerank: 'Local evidence embedding-reranked',
  history_retrieval: 'Private history searched',
  web_retrieval: 'Web search completed',
  ranking_and_fusion: 'Evidence ranked and fused',
  web_hydration: 'Primary sources hydrated',
  prompt_assembly: 'Grounded prompt assembled',
}

function RetrievalProgress() {
  const progress = useAppStore((state) => state.answerProgress)
  const visible = progress.filter((phase) => phase.status !== 'skipped').slice(-5)
  const latest = visible[visible.length - 1]

  return (
    <div className="overflow-hidden rounded-lg border border-primary/20 bg-card/55">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
        <Activity className="size-3.5" />
        {latest ? PHASE_LABELS[latest.phase] ?? latest.phase.replace(/_/g, ' ') : 'Starting retrieval'}
        <Loader2 className="ml-auto size-3 animate-spin" />
      </div>
      <div className="space-y-1 px-3 py-2.5" aria-live="polite">
        {visible.length === 0 ? (
          <p className="font-mono text-[11px] text-muted-foreground">Opening private execution trace…</p>
        ) : visible.map((phase, index) => (
          <motion.div
            key={`${phase.phase}-${phase.elapsedMs}-${index}`}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground"
          >
            <CheckCircle2 className="size-3 shrink-0 text-primary/70" />
            <span className="truncate">{PHASE_LABELS[phase.phase] ?? phase.phase.replace(/_/g, ' ')}</span>
            <span className="ml-auto shrink-0 tabular-nums text-foreground/55">
              {phase.durationMs >= 1000 ? `${(phase.durationMs / 1000).toFixed(1)}s` : `${phase.durationMs}ms`}
            </span>
          </motion.div>
        ))}
      </div>
    </div>
  )
}

/**
 * A withheld draft is never shown or reused automatically. Keeping it is a
 * separate, explicit action; it is stored as a labelled failed draft and
 * excluded from recall.
 */
function WithheldDraftNotice({ message }: { message: string }) {
  const withheldDraft = useAppStore((state) => state.withheldDraft)
  const save = useLibraryStore((state) => state.save)
  const [outcome, setOutcome] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-2 rounded-xl border border-destructive/25 bg-destructive/[0.04] p-3" role="alert">
      <p className="text-sm text-destructive">{message}</p>
      {withheldDraft && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-[11px]"
            disabled={busy || outcome != null}
            onClick={async () => {
              const capture = captureCurrentResult({ failedDraft: { requestId: withheldDraft.requestId, question: withheldDraft.query, mode: withheldDraft.mode } })
              if (!capture) return
              setBusy(true)
              const result = await save({ kind: withheldDraft.mode === 'research' ? 'research' : 'answer', preset: 'prose', capture, tags: ['failed-draft'] })
              setBusy(false)
              setOutcome(result.status === 'failed' ? result.message : 'Kept as a failed draft. It is labelled and never used as evidence.')
            }}
          >
            {busy ? <Loader2 className="size-3 animate-spin" /> : <Archive className="size-3" />} Keep withheld draft (labelled as failed)
          </Button>
          <span>{outcome ?? 'Optional. The draft stays out of answers, follow-ups, and recall.'}</span>
        </div>
      )}
    </div>
  )
}

export function AnswerPanel() {
  const answer = useAppStore((s) => s.answer)
  const thinking = useAppStore((s) => s.thinking)
  const isThinking = useAppStore((s) => s.isThinking)
  const isLoading = useAppStore((s) => s.isLoading)
  const error = useAppStore((s) => s.error)
  const mode = useAppStore((s) => s.mode)
  const showThinking = useSettingsStore((s) => s.showThinking)
  const answerProgress = useAppStore((s) => s.answerProgress)
  const proseRef = useRef<HTMLDivElement>(null)
  const [selectionCapture, setSelectionCapture] = useState<SaveCapture['selection'] | null>(null)
  const [selectionDialog, setSelectionDialog] = useState(false)

  const updateSelection = useCallback(() => {
    if (isLoading) return
    setSelectionCapture(captureMarkdownSelection(proseRef.current, useAppStore.getState().answer))
  }, [isLoading])

  if (error && mode === 'ai') return <WithheldDraftNotice message={error} />

  if (isLoading && !answer && !thinking) {
    return (
      <div className="space-y-4">
        <RetrievalProgress />
        {answerProgress.length < 2 && (
          <div className="space-y-3 opacity-60">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        )}
      </div>
    )
  }

  if (!answer && !thinking) {
    return <p className="text-muted-foreground text-sm">Ask a question to get a grounded AI answer with citations.</p>
  }

  return (
    <div className="space-y-4">
      {showThinking && (thinking || isThinking) && <ThinkingVisualizer thinking={thinking} isThinking={isThinking} />}
      {answer && (
        <div className="relative">
          {selectionCapture && !isLoading && (
            <div className="sticky top-2 z-10 mb-2 flex justify-end">
              <Button
                size="sm"
                className="h-7 gap-1.5 rounded-full text-xs shadow-md"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setSelectionDialog(true)}
              >
                <Highlighter className="size-3.5" /> Save selected passage{selectionCapture.partial ? ' (whole paragraphs)' : ''}
              </Button>
            </div>
          )}
          <div
            ref={proseRef}
            className="prose prose-sm dark:prose-invert max-w-none"
            onClick={handleCitationClick}
            onMouseUp={updateSelection}
            onKeyUp={(e) => {
              updateSelection()
              if (e.key === 'Enter' || e.key === ' ') {
                const target = (e.target as HTMLElement).closest('[data-citation]')
                if (target) {
                  e.preventDefault()
                  ;(target as HTMLElement).click()
                }
              }
            }}
          >
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath, remarkCitations]} rehypePlugins={[rehypeKatex]} components={markdownComponents}>
              {answer}
            </ReactMarkdown>
            {isLoading && (
              <span className="inline-block ml-0.5 align-middle text-primary" style={{ animation: 'blink 1s step-end infinite' }} aria-hidden>▊</span>
            )}
          </div>
        </div>
      )}
      {answer && !isLoading && (
        <>
          <KeyTakeaways />
          {mode === 'ai' && <AnswerRefinements mode="ai" />}
        </>
      )}
      <SaveDialog
        open={selectionDialog}
        onClose={() => setSelectionDialog(false)}
        kind="passage"
        initialPreset="selection"
        captureFactory={() => captureCurrentResult({ selection: selectionCapture ?? undefined })}
      />
    </div>
  )
}

export { AnswerMetadataBar, AnswerHeaderActions }
