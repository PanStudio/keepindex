import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Folder, Library, RotateCcw } from 'lucide-react'
import { useAppStore, type LibraryScope } from '@/stores/app-store'
import { useLibraryStore } from '@/stores/library-store'
import { cn } from '@/lib/utils'

interface CollectionsScopeControlProps {
  compact?: boolean
  /** Called when the popover opens so a parent can close competing overlays. */
  onOpen?: () => void
}

type ScopeMode = 'include' | 'exclude' | 'only'

const SCOPE_OPTIONS: Array<{ value: ScopeMode; label: string; desc: string }> = [
  { value: 'include', label: 'Include saved', desc: 'Search collections alongside other sources' },
  { value: 'exclude', label: 'Exclude saved', desc: 'Search without saved knowledge' },
  { value: 'only', label: 'Only saved', desc: 'Search only within saved knowledge' },
]

export function CollectionsScopeControl({ compact = false, onOpen }: CollectionsScopeControlProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const libraryScope = useAppStore((state) => state.libraryScope)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const searchTarget = useAppStore((state) => state.searchTarget)
  const setSearchTarget = useAppStore((state) => state.setSearchTarget)
  const collectionScope = useAppStore((state) => state.collectionScope)
  const setCollectionScope = useAppStore((state) => state.setCollectionScope)

  const collections = useLibraryStore((state) => state.collections)
  const loadSidebar = useLibraryStore((state) => state.loadSidebar)

  useEffect(() => {
    if (collections.length === 0) {
      void loadSidebar()
    }
  }, [collections.length, loadSidebar])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const currentMode: ScopeMode = searchTarget === 'saved' ? 'only' : libraryScope === 'exclude' ? 'exclude' : 'include'
  const isDefault = currentMode === 'include' && collectionScope.length === 0

  const handleModeChange = (mode: ScopeMode) => {
    if (mode === 'only') {
      setSearchTarget('saved')
      setLibraryScope('include')
    } else {
      if (searchTarget === 'saved') {
        setSearchTarget('all')
      }
      setLibraryScope(mode as LibraryScope)
    }
  }

  const toggleCollection = (id: string) => {
    if (collectionScope.includes(id)) {
      setCollectionScope(collectionScope.filter((c) => c !== id))
    } else {
      setCollectionScope([...collectionScope, id])
    }
  }

  const handleReset = () => {
    setLibraryScope('include')
    if (searchTarget === 'saved') setSearchTarget('all')
    setCollectionScope([])
  }

  const activeOption = SCOPE_OPTIONS.find((opt) => opt.value === currentMode)

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => {
          if (!open) onOpen?.()
          setOpen(!open)
        }}
        className={cn(
          'inline-flex items-center gap-1 rounded-full border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
          compact ? 'h-6 sm:h-7' : 'h-7 sm:h-8',
          !isDefault
            ? 'border-primary/50 bg-primary/10 text-primary'
            : 'border-border/60 bg-background/55 text-muted-foreground hover:border-primary/35 hover:text-foreground'
        )}
        title={`Collections scope: ${activeOption?.label ?? 'Include saved'}${collectionScope.length > 0 ? ` (${collectionScope.length} selected)` : ''}`}
        aria-label="Collections search scope"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Library className="size-3 shrink-0" />
        <span className="hidden sm:inline">
          {currentMode === 'only' ? 'Saved only' : currentMode === 'exclude' ? 'No saved' : 'Saved'}
        </span>
        {!isDefault && (
          <span className="flex size-1.5 rounded-full bg-primary" aria-label="Non-default scope active" />
        )}
        <ChevronDown className={cn('size-2.5 opacity-60 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Collections scope options"
          className="absolute right-0 top-full z-50 mt-1.5 w-64 rounded-xl border border-border/80 bg-card p-3 shadow-xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between pb-2 border-b border-border/50">
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground font-semibold">
              Collections scope
            </span>
            {!isDefault && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 font-mono text-[9px] text-muted-foreground hover:text-primary"
                title="Reset to default (Include saved, all collections)"
              >
                <RotateCcw className="size-2.5" />
                <span>Reset</span>
              </button>
            )}
          </div>

          <div className="mt-2 space-y-1">
            {SCOPE_OPTIONS.map((option) => {
              const selected = currentMode === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => handleModeChange(option.value)}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                    selected ? 'bg-primary/10 text-primary font-medium' : 'hover:bg-muted text-foreground'
                  )}
                >
                  <span className={cn('mt-0.5 size-3 rounded-full border flex items-center justify-center shrink-0', selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>
                    {selected && <Check className="size-2 stroke-[3]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="leading-tight">{option.label}</p>
                    <p className="text-[10px] text-muted-foreground leading-normal mt-0.5">{option.desc}</p>
                  </div>
                </button>
              )
            })}
          </div>

          {currentMode !== 'exclude' && (
            <div className="mt-3 border-t border-border/50 pt-2">
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
                  Collections filter
                </span>
                {collectionScope.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCollectionScope([])}
                    className="font-mono text-[9px] text-muted-foreground hover:text-foreground"
                  >
                    Clear ({collectionScope.length})
                  </button>
                )}
              </div>

              {collections.length === 0 ? (
                <p className="text-[11px] text-muted-foreground italic py-1">No collections created yet.</p>
              ) : (
                <div className="max-h-36 space-y-0.5 overflow-y-auto pr-0.5">
                  {collections.map((collection) => {
                    const checked = collectionScope.includes(collection.id)
                    return (
                      <label
                        key={collection.id}
                        className={cn(
                          'flex items-center gap-2 rounded-md px-1.5 py-1 text-xs cursor-pointer hover:bg-muted transition-colors',
                          checked && 'text-primary font-medium'
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCollection(collection.id)}
                          className="size-3.5 rounded border-border"
                        />
                        <Folder className="size-3 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{collection.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground/70">{collection.itemCount}</span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
