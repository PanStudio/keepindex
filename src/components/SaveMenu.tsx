import { useState } from 'react'
import { Bookmark, BookmarkCheck, ChevronDown, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SaveDialog } from '@/components/SaveDialog'
import { useLibraryStore } from '@/stores/library-store'
import { cn } from '@/lib/utils'
import type { SaveCapture, SaveKind, SavePreset } from '../../shared/library-policy'

type SaveMenuProps = {
  kind: SaveKind
  captureFactory: () => SaveCapture | null
  disabled?: boolean
  /** Preset for the one-click save; defaults to the remembered preference. */
  quickPreset?: SavePreset
  label?: string
  compact?: boolean
}

/**
 * One click saves with the remembered default. The chevron opens the full
 * dialog with presets, advanced components, and a preview of what is kept.
 */
export function SaveMenu({ kind, captureFactory, disabled, quickPreset, label = 'Save', compact }: SaveMenuProps) {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [lastKey, setLastKey] = useState<string | null>(null)
  const save = useLibraryStore((state) => state.save)
  const defaultPreset = useLibraryStore((state) => state.defaultPreset)
  const customComponents = useLibraryStore((state) => state.customComponents)
  const defaultCollectionIds = useLibraryStore((state) => state.defaultCollectionIds)
  const outcome = useLibraryStore((state) => (lastKey ? state.saves[lastKey] : undefined))

  const quickSave = async () => {
    const capture = captureFactory()
    if (!capture) return
    const preset = quickPreset ?? (defaultPreset === 'selection' ? 'complete' : defaultPreset)
    const result = await save({
      kind,
      preset,
      components: preset === 'custom' ? customComponents : undefined,
      capture,
      collectionIds: defaultCollectionIds,
    })
    setLastKey(result.key)
  }

  const pending = outcome?.status === 'pending'
  const saved = outcome?.status === 'saved' || outcome?.status === 'duplicate'

  return (
    <>
      <div className={cn('inline-flex items-center overflow-hidden rounded-full border', saved ? 'border-primary/50 text-primary' : 'border-border/70')}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void quickSave()}
          disabled={disabled || pending}
          className={cn('h-7 gap-1.5 rounded-none px-2.5 text-xs', compact && 'px-2')}
          title={saved ? outcome?.message : 'Save to Collections (Ctrl+S)'}
          aria-label={saved ? 'Saved to Collections' : `${label} to Collections`}
        >
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : saved ? <BookmarkCheck className="size-3.5" /> : <Bookmark className="size-3.5" />}
          {!compact && <span>{saved ? 'Saved' : label}</span>}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setDialogOpen(true)}
          disabled={disabled}
          className="h-7 rounded-none border-l border-border/60 px-1.5"
          title="Choose what to keep"
          aria-label="Save options"
          aria-haspopup="dialog"
        >
          <ChevronDown className="size-3.5" />
        </Button>
      </div>
      <SaveDialog open={dialogOpen} onClose={() => setDialogOpen(false)} captureFactory={captureFactory} kind={kind} />
    </>
  )
}
