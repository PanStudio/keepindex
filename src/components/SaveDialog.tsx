import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, FolderPlus, Loader2, Settings2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useLibraryStore } from '@/stores/library-store'
import { cn } from '@/lib/utils'
import {
  SAVE_PRESETS,
  formatBytes,
  planSave,
  resolveComponents,
  type SaveCapture,
  type SaveComponents,
  type SaveKind,
  type SavePreset,
} from '../../shared/library-policy'

export type SaveDialogProps = {
  open: boolean
  onClose: () => void
  /** Called once when the dialog opens, so the preview matches what is saved. */
  captureFactory: () => SaveCapture | null
  kind: SaveKind
  initialPreset?: SavePreset
  title?: string
}

const ANSWER_PRESETS: SavePreset[] = ['complete', 'selection', 'prose', 'links', 'local-pointers', 'evidence', 'trail', 'custom']
const SOURCE_PRESETS: SavePreset[] = ['evidence', 'links', 'local-pointers', 'custom']

function presetsFor(kind: SaveKind): SavePreset[] {
  if (kind === 'search' || kind === 'source' || kind === 'sources') return SOURCE_PRESETS
  if (kind === 'passage') return ['selection', 'custom']
  return ANSWER_PRESETS
}

function Toggle({ label, detail, checked, onChange, disabled }: { label: string; detail?: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted/50', disabled && 'cursor-not-allowed opacity-45')}>
      <input type="checkbox" className="mt-0.5 size-3.5 accent-[var(--primary)]" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0">
        <span className="block text-xs font-medium">{label}</span>
        {detail && <span className="block text-[10px] leading-snug text-muted-foreground">{detail}</span>}
      </span>
    </label>
  )
}

/**
 * The save flow. Presets cover common intents; Advanced exposes every
 * component independently. The preview is computed by the same policy the
 * server enforces, so what it lists is what will be stored.
 */
export function SaveDialog({ open, onClose, captureFactory, kind, initialPreset, title }: SaveDialogProps) {
  const defaultPreset = useLibraryStore((state) => state.defaultPreset)
  const customDefault = useLibraryStore((state) => state.customComponents)
  const defaultCollectionIds = useLibraryStore((state) => state.defaultCollectionIds)
  const collections = useLibraryStore((state) => state.collections)
  const loadSidebar = useLibraryStore((state) => state.loadSidebar)
  const save = useLibraryStore((state) => state.save)
  const setDefaultPreset = useLibraryStore((state) => state.setDefaultPreset)
  const setCustomComponents = useLibraryStore((state) => state.setCustomComponents)
  const setDefaultCollectionIds = useLibraryStore((state) => state.setDefaultCollectionIds)
  const dialogRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  const [capture, setCapture] = useState<SaveCapture | null>(null)
  const [preset, setPreset] = useState<SavePreset>('complete')
  const [components, setComponents] = useState<SaveComponents>(SAVE_PRESETS.complete.components)
  const [advanced, setAdvanced] = useState(false)
  const [collectionIds, setCollectionIds] = useState<string[]>([])
  const [newCollection, setNewCollection] = useState('')
  const [tags, setTags] = useState('')
  const [itemTitle, setItemTitle] = useState('')
  const [note, setNote] = useState('')
  const [remember, setRemember] = useState(false)
  const [status, setStatus] = useState<{ state: 'idle' | 'pending' | 'saved' | 'failed'; message?: string; key?: string }>({ state: 'idle' })

  useEffect(() => {
    if (!open) return
    returnFocus.current = document.activeElement as HTMLElement | null
    const nextCapture = captureFactory()
    setCapture(nextCapture)
    const available = presetsFor(kind)
    const wanted = initialPreset ?? (nextCapture?.selection ? 'selection' : defaultPreset)
    const chosen = available.includes(wanted) && !(wanted === 'selection' && !nextCapture?.selection) ? wanted : available[0]
    setPreset(chosen)
    setComponents(chosen === 'custom' ? customDefault : resolveComponents(chosen))
    setCollectionIds(defaultCollectionIds)
    setItemTitle(title ?? '')
    setNewCollection('')
    setTags('')
    setNote('')
    setAdvanced(chosen === 'custom')
    setStatus({ state: 'idle' })
    void loadSidebar()
    requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus())
    // Capture once per opening: later renders must not change what is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      returnFocus.current?.focus?.()
    }
  }, [open, onClose])

  const effective = preset === 'custom' ? components : resolveComponents(preset)
  const plan = useMemo(() => (capture ? planSave(capture, preset, preset === 'custom' ? components : undefined, kind) : null), [capture, preset, components, kind])

  const choosePreset = (next: SavePreset) => {
    setPreset(next)
    setComponents(next === 'custom' ? components : resolveComponents(next))
    if (next === 'custom') setAdvanced(true)
  }
  const updateComponent = <K extends keyof SaveComponents>(key: K, value: SaveComponents[K]) => {
    setPreset('custom')
    setComponents((current) => ({ ...(preset === 'custom' ? current : effective), [key]: value }))
  }

  const submit = async () => {
    if (!capture || !plan) return
    setStatus({ state: 'pending', message: 'Saving…', key: status.key })
    if (remember) {
      setDefaultPreset(preset === 'selection' ? 'complete' : preset)
      if (preset === 'custom') setCustomComponents(components)
      setDefaultCollectionIds(collectionIds)
    }
    const outcome = await save({
      kind,
      preset,
      components: preset === 'custom' ? components : undefined,
      capture,
      title: itemTitle.trim() || undefined,
      note: note.trim() || undefined,
      tags: tags.split(/[,\s]+/).map((tag) => tag.trim()).filter(Boolean),
      collectionIds,
      newCollectionName: newCollection.trim() || undefined,
    }, status.key)
    if (outcome.status === 'failed') {
      // Keep the idempotency key: a retry cannot create a duplicate.
      setStatus({ state: 'failed', message: outcome.message, key: outcome.key })
      return
    }
    setStatus({ state: 'saved', message: outcome.message, key: outcome.key })
    window.setTimeout(onClose, 900)
  }

  const presetOptions = presetsFor(kind)
  const retained = plan ? [
    plan.body.markdown ? `${plan.body.kind === 'selection' ? 'Selected passage' : 'Answer text'}${plan.body.citationStyle === 'retained' ? ' with citations' : plan.body.citationStyle === 'stripped' ? ' (citations removed)' : ''}` : null,
    plan.evidence.filter((item) => item.retainExcerpt).length ? `${plan.evidence.filter((item) => item.retainExcerpt).length} source excerpt(s) with attribution` : null,
    plan.evidence.filter((item) => item.sourceKind !== 'local' && !item.retainExcerpt).length ? `${plan.evidence.filter((item) => item.sourceKind !== 'local' && !item.retainExcerpt).length} link(s), no text` : null,
    plan.evidence.filter((item) => item.sourceKind === 'local' && !item.retainExcerpt).length ? `${plan.evidence.filter((item) => item.sourceKind === 'local' && !item.retainExcerpt).length} local pointer(s), no file text` : null,
    plan.citations.length ? `Citation graph: ${plan.citations.length} claim(s)` : null,
    plan.trail ? 'Research trail' : null,
    plan.runtime ? 'Model and timing record' : null,
  ].filter((value): value is string => Boolean(value)) : []

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <motion.div
            ref={dialogRef}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-dialog-title"
            className="fixed inset-x-3 bottom-3 top-auto z-[61] mx-auto flex max-h-[88vh] max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl sm:inset-x-6 sm:top-[8vh] sm:bottom-auto"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
              <div>
                <h2 id="save-dialog-title" className="text-sm font-semibold">Save to Collections</h2>
                <p className="font-mono text-[9px] uppercase tracking-[0.13em] text-muted-foreground">choose what is kept · stored on this computer</p>
              </div>
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close save dialog"><X className="size-4" /></Button>
            </div>

            {!capture ? (
              <p className="p-6 text-sm text-muted-foreground">There is nothing complete to save yet. Wait for the answer to finish, or select sources to save.</p>
            ) : (
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                <fieldset>
                  <legend className="section-kicker mb-2">What to keep</legend>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {presetOptions.map((option, index) => {
                      const meta = option === 'custom' ? { label: 'Custom', description: 'Choose each component below.' } : SAVE_PRESETS[option]
                      const disabled = option === 'selection' && !capture.selection
                      return (
                        <button
                          key={option}
                          type="button"
                          data-autofocus={index === 0 ? true : undefined}
                          disabled={disabled}
                          onClick={() => choosePreset(option)}
                          aria-pressed={preset === option}
                          className={cn(
                            'rounded-xl border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                            preset === option ? 'border-primary/60 bg-primary/[0.07]' : 'border-border/60 hover:border-primary/35'
                          )}
                        >
                          <span className="flex items-center gap-1.5 text-xs font-semibold">{preset === option && <Check className="size-3 text-primary" />}{meta.label}</span>
                          <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">{disabled ? 'Select text in the answer first.' : meta.description}</span>
                        </button>
                      )
                    })}
                  </div>
                </fieldset>

                <div>
                  <button type="button" onClick={() => setAdvanced((value) => !value)} className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground" aria-expanded={advanced}>
                    <Settings2 className="size-3" /> Advanced <ChevronDown className={cn('size-3 transition-transform', advanced && 'rotate-180')} />
                  </button>
                  {advanced && (
                    <div className="mt-2 grid gap-0.5 rounded-xl border border-border/60 p-2 sm:grid-cols-2">
                      <label className="col-span-full flex items-center gap-2 px-2 py-1 text-xs">
                        <span className="w-24 shrink-0 font-medium">Answer text</span>
                        <select value={effective.answer} onChange={(event) => updateComponent('answer', event.target.value as SaveComponents['answer'])} className="rounded-md border border-border bg-muted/40 px-2 py-1 text-xs">
                          <option value="full">Full answer</option>
                          <option value="selection" disabled={!capture.selection}>Selected passage</option>
                          <option value="none">Don’t keep</option>
                        </select>
                      </label>
                      <label className="col-span-full flex items-center gap-2 px-2 py-1 text-xs">
                        <span className="w-24 shrink-0 font-medium">Source text</span>
                        <select value={effective.excerpts} onChange={(event) => updateComponent('excerpts', event.target.value as SaveComponents['excerpts'])} className="rounded-md border border-border bg-muted/40 px-2 py-1 text-xs">
                          <option value="cited">Cited excerpts</option>
                          <option value="all">All retrieved excerpts</option>
                          <option value="none">Don’t keep</option>
                        </select>
                      </label>
                      <Toggle label="Citations" detail="Markers and which claim cites which source" checked={effective.citations} onChange={(value) => updateComponent('citations', value)} />
                      <Toggle label="Web links" detail="URLs, titles, dates" checked={effective.links} onChange={(value) => updateComponent('links', value)} />
                      <Toggle label="Local pointers" detail="File path and lines, never file contents" checked={effective.localPointers} onChange={(value) => updateComponent('localPointers', value)} />
                      <Toggle label="Research trail" detail="Queries, providers, selection counts" checked={effective.trail} onChange={(value) => updateComponent('trail', value)} />
                      <Toggle label="Model and timings" detail="Model, endpoint location, latency" checked={effective.runtime} onChange={(value) => updateComponent('runtime', value)} />
                      <Toggle label="Full page text" detail="Only where KeepIndex fetched the page" checked={effective.snapshots} onChange={(value) => updateComponent('snapshots', value)} />
                    </div>
                  )}
                </div>

                {plan && (
                  <section className="rounded-xl border border-border/60 bg-muted/25 p-3" aria-live="polite">
                    <div className="flex items-center justify-between gap-2">
                      <p className="section-kicker">Preview</p>
                      <span className="font-mono text-[10px] text-muted-foreground">≈ {formatBytes(plan.approxBytes)}</span>
                    </div>
                    {retained.length > 0 ? (
                      <ul className="mt-2 space-y-0.5 text-xs">{retained.map((line) => <li key={line} className="flex gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-primary" />{line}</li>)}</ul>
                    ) : (
                      <p className="mt-2 text-xs text-destructive">Nothing would be saved with these choices.</p>
                    )}
                    {plan.effects.length > 0 && <ul className="mt-2 space-y-0.5 border-t border-border/50 pt-2 text-[11px] text-foreground/80">{plan.effects.map((effect) => <li key={effect}>{effect}</li>)}</ul>}
                    {plan.omissions.length > 0 && (
                      <details className="mt-2 text-[11px] text-muted-foreground">
                        <summary className="cursor-pointer">Not kept or unavailable ({plan.omissions.length})</summary>
                        <ul className="mt-1 space-y-0.5">{plan.omissions.map((omission) => <li key={`${omission.field}-${omission.reason}`}><span className="font-medium">{omission.field}:</span> {omission.reason}</li>)}</ul>
                      </details>
                    )}
                    {plan.answerStatus === 'failed_draft' && <p className="mt-2 text-[11px] font-medium text-[oklch(0.6_0.15_40)]">This draft failed KeepIndex’s evidence checks. It will be labelled and never used as evidence.</p>}
                  </section>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs">
                    <span className="mb-1 block font-medium">Title</span>
                    <input value={itemTitle} onChange={(event) => setItemTitle(event.target.value)} placeholder={capture.question.slice(0, 80)} className="w-full rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary" />
                  </label>
                  <label className="block text-xs">
                    <span className="mb-1 block font-medium">Tags</span>
                    <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="release, security" className="w-full rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary" />
                  </label>
                </div>

                <fieldset>
                  <legend className="mb-1 text-xs font-medium">Collections</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {collections.map((collection) => {
                      const selected = collectionIds.includes(collection.id)
                      return (
                        <button key={collection.id} type="button" aria-pressed={selected} onClick={() => setCollectionIds((ids) => selected ? ids.filter((id) => id !== collection.id) : [...ids, collection.id])} className={cn('rounded-full border px-2.5 py-1 text-[11px]', selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:border-primary/40')}>
                          {collection.name}
                        </button>
                      )
                    })}
                    <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5">
                      <FolderPlus className="size-3 text-muted-foreground" />
                      <input value={newCollection} onChange={(event) => setNewCollection(event.target.value)} placeholder="New collection" aria-label="New collection name" className="w-28 bg-transparent text-[11px] outline-none" />
                    </span>
                  </div>
                </fieldset>

                <label className="block text-xs">
                  <span className="mb-1 block font-medium">Note <span className="font-normal text-muted-foreground">(your annotation, kept separate from the captured answer)</span></span>
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} className="w-full resize-y rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary" />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 border-t border-border/60 px-4 py-3">
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <input type="checkbox" className="size-3.5" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Make these my defaults
              </label>
              <p className={cn('min-w-0 flex-1 truncate text-[11px]', status.state === 'failed' ? 'text-destructive' : 'text-muted-foreground')} role="status">
                {status.message}
              </p>
              <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
              <Button size="sm" onClick={() => void submit()} disabled={!capture || !plan || retained.length === 0 && !note.trim() || status.state === 'pending' || status.state === 'saved'} className="gap-1.5">
                {status.state === 'pending' ? <Loader2 className="size-3.5 animate-spin" /> : status.state === 'saved' ? <Check className="size-3.5" /> : null}
                {status.state === 'failed' ? 'Retry save' : status.state === 'saved' ? 'Saved' : 'Save'}
              </Button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
