import { openCitation } from '@/components/AnswerPanel'
import { markdownComponents, remarkCitations } from '@/lib/markdown-components'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useAppStore } from '@/stores/app-store'

/** Each old answer keeps its own text and numbering. It is never rendered
 * through the current answer's citation resolver. */
export function ConversationHistory() {
  const turns = useAppStore((s) => s.conversationTurns)
  if (!turns.length) return null
  return <section aria-label="Earlier in this conversation" className="mb-7 max-w-5xl border-l-2 border-primary/30 pl-4 sm:pl-6">
    <p className="section-kicker mb-3">Continuing the conversation · {turns.length + 1} turns</p>
    <div className="space-y-2">
      {turns.map((turn, i) => <details key={turn.requestId} className="group rounded-xl border border-border/60 bg-muted/20 px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-foreground/85"><span className="mr-3 font-mono text-[10px] text-muted-foreground">{String(i + 1).padStart(2, '0')}</span>{turn.query}</summary>
        <div className="prose prose-sm dark:prose-invert mt-4 max-w-none" onClick={(event) => { const raw = (event.target as HTMLElement).closest('[data-citation]')?.getAttribute('data-citation'); if (raw) openCitation(raw, turn.sources) }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { const raw = (event.target as HTMLElement).closest('[data-citation]')?.getAttribute('data-citation'); if (raw) { event.preventDefault(); openCitation(raw, turn.sources) } } }}><ReactMarkdown remarkPlugins={[remarkGfm, remarkCitations]} components={markdownComponents}>{turn.answer}</ReactMarkdown></div>
        <p className="mt-3 text-xs text-muted-foreground">Earlier answer · its citation numbers refer to that turn’s sources.</p>
      </details>)}
    </div>
  </section>
}
