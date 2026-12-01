import { Skeleton } from '@/components/ui/skeleton'
import { useAppStore } from '@/stores/app-store'
import { cn } from '@/lib/utils'

export function RelatedQuestionsPanel() {
  const relatedQuestions = useAppStore((s) => s.relatedQuestions)
  const relatedQuestionsLoading = useAppStore((s) => s.relatedQuestionsLoading)
  const relatedQuestionsStatus = useAppStore((s) => s.relatedQuestionsStatus)
  const continueConversation = useAppStore((s) => s.continueConversation)
  function handleClick(question: string) {
    void continueConversation(question)
  }

  if (relatedQuestionsLoading) {
    return (
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-8 w-32 rounded-full" />
        ))}
      </div>
    )
  }

  if (relatedQuestions.length === 0) {
    if (relatedQuestionsStatus === 'unavailable') {
      return (
        <div className="text-xs text-muted-foreground/60 italic px-1 py-0.5">
          Follow-ups unavailable
        </div>
      )
    }
    return null
  }

  return (
    <div className="flex flex-wrap gap-2">
      {relatedQuestions.map((q, i) => (
        <button
          key={i}
          type="button"
          onClick={() => handleClick(q)}
          className={cn(
            'rounded-full border border-border/60 px-3 py-1.5 text-xs font-medium',
            'hover:bg-accent hover:border-accent-foreground/20 transition-colors',
            'text-left line-clamp-2 max-w-full'
          )}
        >
          {q}
        </button>
      ))}
    </div>
  )
}
