import { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, BookmarkCheck, Loader2, X } from 'lucide-react'
import { useAppStore } from '@/stores/app-store'
import { useLibraryStore } from '@/stores/library-store'
import { cn } from '@/lib/utils'

/**
 * Save feedback distinguishes pending, durably saved, and failed. "Saved"
 * appears only after the server confirmed the SQLite commit.
 */
export function SaveToast() {
  const lastSave = useLibraryStore((state) => state.lastSave)
  const dismiss = useLibraryStore((state) => state.dismissLastSave)
  const openItem = useLibraryStore((state) => state.openItem)
  const deleteItem = useLibraryStore((state) => state.deleteItem)
  const retry = useLibraryStore((state) => state.retrySave)
  const setView = useAppStore((state) => state.setView)

  useEffect(() => {
    if (!lastSave || lastSave.status === 'pending' || lastSave.status === 'failed') return
    const timer = window.setTimeout(dismiss, 7000)
    return () => window.clearTimeout(timer)
  }, [lastSave, dismiss])

  return (
    <AnimatePresence>
      {lastSave && (
        <motion.div
          key={lastSave.key + lastSave.status}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          role={lastSave.status === 'failed' ? 'alert' : 'status'}
          className={cn(
            'fixed bottom-4 right-4 z-[70] w-[min(24rem,calc(100vw-2rem))] rounded-xl border bg-card p-3 shadow-xl',
            lastSave.status === 'failed' ? 'border-destructive/40' : 'border-border'
          )}
        >
          <div className="flex items-start gap-2.5">
            {lastSave.status === 'pending' ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" />
              : lastSave.status === 'failed' ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
                : <BookmarkCheck className="mt-0.5 size-4 shrink-0 text-primary" />}
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-medium">{lastSave.status === 'pending' ? 'Saving to Collections…' : lastSave.status === 'failed' ? 'Not saved' : 'Saved to Collections'}</p>
              <p className="mt-0.5 text-muted-foreground">{lastSave.message}</p>
              {lastSave.effects && lastSave.effects.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[11px] text-foreground/75">{lastSave.effects.slice(0, 3).map((effect) => <li key={effect}>{effect}</li>)}</ul>
              )}
              <div className="mt-2 flex gap-3 font-mono text-[10px] uppercase tracking-[0.1em]">
                {lastSave.itemId && lastSave.status !== 'pending' && (
                  <button type="button" className="text-primary hover:underline" onClick={() => { setView('library'); void openItem(lastSave.itemId!); dismiss() }}>Open</button>
                )}
                {lastSave.itemId && lastSave.status === 'saved' && (
                  <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => { void deleteItem(lastSave.itemId!, false); dismiss() }}>Undo (move to trash)</button>
                )}
                {lastSave.status === 'failed' && (
                  <button type="button" className="text-primary hover:underline" onClick={() => void retry(lastSave.key)}>Retry</button>
                )}
              </div>
            </div>
            <button type="button" onClick={dismiss} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
