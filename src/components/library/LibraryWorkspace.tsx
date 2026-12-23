import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpenText,
  Download,
  FolderPlus,
  Globe2,
  History,
  Inbox,
  Library,
  Loader2,
  Pin,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LibraryItemDetailView } from '@/components/library/LibraryItemDetail'
import { useLibraryStore, type LibraryFilter } from '@/stores/library-store'
import { downloadLibraryExport, importLibraryFile, previewLibraryExport, type ExportPreview } from '@/lib/library-export'
import { cn } from '@/lib/utils'
import type { LibraryItemSummary } from '../../../shared/library-types'

const ROW_HEIGHT = 104
const OVERSCAN = 6

export function formatDate(timestamp: number | null | undefined): string {
  if (!timestamp) return '—'
  const days = Math.floor((Date.now() - timestamp) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return new Date(timestamp).toLocaleDateString()
}

export function statusBadge(item: Pick<LibraryItemSummary, 'answerStatus' | 'origin' | 'kind'>): { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } | null {
  if (item.answerStatus === 'failed_draft') return { label: 'Failed draft · not evidence', tone: 'bad' }
  if (item.answerStatus === 'legacy') return { label: 'Saved before v1.2', tone: 'muted' }
  if (item.answerStatus === 'unverified') return { label: 'Unverified answer', tone: 'warn' }
  if (item.answerStatus === 'extractive') return { label: 'Source excerpts', tone: 'ok' }
  if (item.answerStatus === 'accepted') return { label: 'Citations checked', tone: 'muted' }
  if (item.kind === 'note') return { label: 'Your note', tone: 'muted' }
  return null
}

const TONE: Record<'ok' | 'warn' | 'bad' | 'muted', string> = {
  ok: 'border-primary/30 text-primary',
  warn: 'border-[oklch(0.68_0.13_75/0.45)] text-[oklch(0.6_0.13_75)]',
  bad: 'border-destructive/40 text-destructive',
  muted: 'border-border text-muted-foreground',
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function LibraryWorkspace({ onBack }: { onBack: () => void }) {
  const filter = useLibraryStore((state) => state.filter)
  const activeItemId = useLibraryStore((state) => state.activeItemId)
  const refresh = useLibraryStore((state) => state.refresh)
  const loadSidebar = useLibraryStore((state) => state.loadSidebar)
  const migrate = useLibraryStore((state) => state.migrateLegacyBrowserSaves)
  const openItem = useLibraryStore((state) => state.openItem)
  const error = useLibraryStore((state) => state.error)

  useEffect(() => {
    void loadSidebar()
    void refresh()
    void migrate()
  }, [loadSidebar, refresh, migrate])

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-0 px-3 pb-10 pt-4 sm:px-6 lg:grid-cols-[15rem_minmax(18rem,26rem)_1fr]">
      <div className={cn('mb-3 flex items-center gap-2 lg:col-span-3', activeItemId && 'max-lg:hidden')}>
        <Button variant="ghost" size="sm" onClick={onBack} className="h-8 gap-1.5 text-xs"><ArrowLeft className="size-3.5" /> Search</Button>
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Library className="size-4 text-primary" /> Collections</h1>
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">saved on this computer</span>
      </div>
      {error && (
        <p className="mb-3 rounded-lg border border-destructive/30 bg-destructive/[0.05] px-3 py-2 text-xs text-destructive lg:col-span-3" role="alert">{error}</p>
      )}
      <aside className={cn('lg:pr-4', activeItemId && 'max-lg:hidden')} aria-label="Collections navigation">
        <LibrarySidebar />
      </aside>
      <section className={cn('min-w-0 lg:border-l lg:border-border/60 lg:px-4', activeItemId && 'max-lg:hidden')} aria-label="Saved items">
        <LibraryList filter={filter} />
      </section>
      <section className={cn('min-w-0 lg:border-l lg:border-border/60 lg:pl-5', !activeItemId && 'max-lg:hidden')} aria-label="Saved item">
        {activeItemId ? (
          <LibraryItemDetailView onClose={() => void openItem(null)} />
        ) : (
          <div className="hidden h-full min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-border/70 text-center lg:flex">
            <BookOpenText className="size-7 text-muted-foreground/50" />
            <p className="mt-3 text-sm font-medium">Open a saved item</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">Read the saved answer with its evidence, edit notes and tags, compare with current sources, or continue research.</p>
          </div>
        )}
      </section>
    </div>
  )
}

function SidebarButton({ active, onClick, icon, label, count }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; count?: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors', active ? 'bg-foreground text-background' : 'hover:bg-muted')}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && <span className="font-mono text-[10px] opacity-70">{count}</span>}
    </button>
  )
}

function LibrarySidebar() {
  const filter = useLibraryStore((state) => state.filter)
  const collections = useLibraryStore((state) => state.collections)
  const tags = useLibraryStore((state) => state.tags)
  const views = useLibraryStore((state) => state.views)
  const stats = useLibraryStore((state) => state.stats)
  const legacyMigration = useLibraryStore((state) => state.legacyMigration)
  const resetFilter = useLibraryStore((state) => state.resetFilter)
  const createCollection = useLibraryStore((state) => state.createCollection)
  const renameCollection = useLibraryStore((state) => state.renameCollection)
  const deleteCollection = useLibraryStore((state) => state.deleteCollection)
  const saveView = useLibraryStore((state) => state.saveView)
  const deleteView = useLibraryStore((state) => state.deleteView)
  const applyView = useLibraryStore((state) => state.applyView)
  const emptyTrash = useLibraryStore((state) => state.emptyTrash)
  const refresh = useLibraryStore((state) => state.refresh)
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [viewName, setViewName] = useState('')
  const [exportState, setExportState] = useState<{ format: 'markdown' | 'json'; preview: ExportPreview | null; includePrivate: boolean } | null>(null)
  const [transferMessage, setTransferMessage] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const isAll = filter.status === 'active' && !filter.collectionId && !filter.tag && !filter.pinned && !filter.answerStatus
  const filtered = filter.q || filter.kind || filter.sourceType || filter.from != null

  const startExport = async (format: 'markdown' | 'json') => {
    setTransferMessage(null)
    try {
      const preview = await previewLibraryExport({ format, collectionId: filter.collectionId })
      setExportState({ format, preview, includePrivate: true })
    } catch (error) {
      setTransferMessage(error instanceof Error ? error.message : 'Export preview failed.')
    }
  }

  return (
    <nav className="space-y-5 text-sm">
      {legacyMigration.message && (
        <p className={cn('rounded-lg border px-2.5 py-2 text-[11px]', legacyMigration.status === 'failed' ? 'border-destructive/30 text-destructive' : 'border-primary/25 bg-primary/[0.05]')} role="status">{legacyMigration.message}</p>
      )}
      <div className="space-y-0.5">
        <SidebarButton active={isAll} onClick={() => resetFilter()} icon={<Inbox className="size-3.5" />} label="All saved" count={stats?.active} />
        <SidebarButton active={filter.pinned} onClick={() => resetFilter({ pinned: true })} icon={<Pin className="size-3.5" />} label="Pinned" />
        <SidebarButton active={filter.answerStatus === 'failed_draft'} onClick={() => resetFilter({ answerStatus: 'failed_draft' })} icon={<X className="size-3.5" />} label="Failed drafts" />
        <SidebarButton active={filter.status === 'archived'} onClick={() => resetFilter({ status: 'archived' })} icon={<Archive className="size-3.5" />} label="Archive" count={stats?.archived} />
        <SidebarButton active={filter.status === 'trashed'} onClick={() => resetFilter({ status: 'trashed' })} icon={<Trash2 className="size-3.5" />} label="Trash" count={stats?.trashed} />
        {filter.status === 'trashed' && (stats?.trashed ?? 0) > 0 && (
          <button type="button" onClick={() => { if (window.confirm('Permanently delete every item in the trash? Shared evidence still used by other items is kept. Original files are never touched.')) void emptyTrash() }} className="ml-7 text-[10px] text-destructive hover:underline">Empty trash permanently</button>
        )}
      </div>

      <div>
        <p className="section-kicker mb-1.5 px-1">Collections</p>
        <div className="space-y-0.5">
          {collections.map((collection) => editing === collection.id ? (
            <form key={collection.id} className="flex gap-1 px-1" onSubmit={(event) => { event.preventDefault(); if (editName.trim()) void renameCollection(collection.id, editName.trim()); setEditing(null) }}>
              <input autoFocus value={editName} onChange={(event) => setEditName(event.target.value)} onKeyDown={(event) => event.key === 'Escape' && setEditing(null)} aria-label="Collection name" className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-1 text-xs" />
              <button type="submit" className="text-[10px] text-primary">Save</button>
            </form>
          ) : (
            <div key={collection.id} className="group flex items-center">
              <SidebarButton
                active={filter.collectionId === collection.id}
                onClick={() => resetFilter({ collectionId: collection.id })}
                icon={<span className="size-2 rounded-full bg-primary/60" />}
                label={collection.name}
                count={collection.itemCount}
              />
              <div className="hidden shrink-0 gap-1 pl-1 group-focus-within:flex group-hover:flex">
                <button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => { setEditing(collection.id); setEditName(collection.name) }} aria-label={`Rename ${collection.name}`}>Rename</button>
                <button
                  type="button"
                  className="text-[10px] text-destructive"
                  aria-label={`Delete collection ${collection.name}`}
                  onClick={() => { if (window.confirm(`Delete the collection “${collection.name}”? Its ${collection.itemCount} item(s) stay in your library; only this grouping is removed.`)) void deleteCollection(collection.id) }}
                >Delete</button>
              </div>
            </div>
          ))}
          <form className="flex items-center gap-1 px-1 pt-1" onSubmit={(event) => { event.preventDefault(); if (newName.trim()) void createCollection(newName.trim()).then(() => setNewName('')) }}>
            <FolderPlus className="size-3.5 text-muted-foreground" />
            <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="New collection" aria-label="New collection name" className="min-w-0 flex-1 bg-transparent py-1 text-xs outline-none placeholder:text-muted-foreground" />
          </form>
        </div>
      </div>

      <div>
        <p className="section-kicker mb-1.5 px-1">Saved views</p>
        <div className="space-y-0.5">
          {views.length === 0 && <p className="px-1 text-[11px] text-muted-foreground">Filter the list, then save the view here.</p>}
          {views.map((view) => (
            <div key={view.id} className="group flex items-center">
              <SidebarButton active={false} onClick={() => applyView(view)} icon={<Search className="size-3.5" />} label={view.name} />
              <button type="button" className="hidden pl-1 text-[10px] text-muted-foreground hover:text-destructive group-hover:block" onClick={() => void deleteView(view.id)} aria-label={`Delete view ${view.name}`}>×</button>
            </div>
          ))}
          {(filtered || filter.collectionId || filter.tag) && (
            <form className="flex gap-1 px-1 pt-1" onSubmit={(event) => { event.preventDefault(); if (viewName.trim()) void saveView(viewName.trim()).then(() => setViewName('')) }}>
              <input value={viewName} onChange={(event) => setViewName(event.target.value)} placeholder="Name this view" aria-label="Saved view name" className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-1 text-[11px]" />
              <button type="submit" className="text-[10px] text-primary">Save</button>
            </form>
          )}
        </div>
      </div>

      {tags.length > 0 && (
        <div>
          <p className="section-kicker mb-1.5 px-1">Tags</p>
          <div className="flex flex-wrap gap-1 px-1">
            {tags.slice(0, 24).map((entry) => (
              <button key={entry.tag} type="button" onClick={() => resetFilter({ tag: entry.tag })} className={cn('rounded-full border px-2 py-0.5 text-[10px]', filter.tag === entry.tag ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:border-primary/40')}>
                #{entry.tag} <span className="opacity-60">{entry.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5 border-t border-border/60 pt-3">
        <p className="section-kicker px-1">Export and import</p>
        <div className="flex flex-wrap gap-1.5 px-1">
          <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => void startExport('markdown')}><Download className="size-3" /> Markdown</Button>
          <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => void startExport('json')}><Download className="size-3" /> JSON</Button>
          <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => fileRef.current?.click()}><Upload className="size-3" /> Import</Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              try {
                const result = await importLibraryFile(file)
                setTransferMessage(`Imported ${result.imported}, skipped ${result.skipped} identical, kept ${result.variants} conflicting variant(s).`)
                void refresh()
              } catch (error) {
                setTransferMessage(error instanceof Error ? error.message : 'Import failed.')
              }
            }}
          />
        </div>
        {exportState?.preview && (
          <div className="mx-1 rounded-lg border border-border/70 p-2 text-[11px]" role="dialog" aria-label="Export preview">
            <p className="font-medium">{exportState.preview.items} item(s){filter.collectionId ? ' in this collection' : ''} will be exported as {exportState.format === 'markdown' ? 'Markdown' : 'JSON'}.</p>
            <p className="mt-1 text-muted-foreground">Contains {exportState.preview.notes} note(s), {exportState.preview.excerpts} source excerpt(s), {exportState.preview.localPaths} local file path(s), {exportState.preview.historyUrls} browsing-history URL(s){exportState.preview.failedDrafts ? `, ${exportState.preview.failedDrafts} labelled failed draft(s)` : ''}.</p>
            <label className="mt-1.5 flex items-center gap-1.5"><input type="checkbox" checked={exportState.includePrivate} onChange={(event) => setExportState({ ...exportState, includePrivate: event.target.checked })} /> Include notes, excerpts, and full local paths</label>
            <div className="mt-2 flex gap-2">
              <Button size="sm" className="h-6 text-[11px]" onClick={async () => {
                try {
                  await downloadLibraryExport({
                    format: exportState.format,
                    collectionId: filter.collectionId,
                    notes: exportState.includePrivate,
                    excerpts: exportState.includePrivate,
                    localPaths: exportState.includePrivate,
                  })
                  setTransferMessage('Export downloaded. It contains private data; store it accordingly.')
                } catch (error) {
                  setTransferMessage(error instanceof Error ? error.message : 'Export failed.')
                }
                setExportState(null)
              }}>Download</Button>
              <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => setExportState(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {transferMessage && <p className="px-1 text-[11px] text-muted-foreground" role="status">{transferMessage}</p>}
      </div>
    </nav>
  )
}

const DATE_RANGES: Array<{ label: string; days: number | null }> = [
  { label: 'Any time', days: null },
  { label: 'Past week', days: 7 },
  { label: 'Past month', days: 31 },
  { label: 'Past year', days: 366 },
]

function LibraryList({ filter }: { filter: LibraryFilter }) {
  const items = useLibraryStore((state) => state.items)
  const total = useLibraryStore((state) => state.total)
  const loading = useLibraryStore((state) => state.loading)
  const loadingMore = useLibraryStore((state) => state.loadingMore)
  const nextCursor = useLibraryStore((state) => state.nextCursor)
  const selectedIds = useLibraryStore((state) => state.selectedIds)
  const activeItemId = useLibraryStore((state) => state.activeItemId)
  const collections = useLibraryStore((state) => state.collections)
  const setFilter = useLibraryStore((state) => state.setFilter)
  const loadMore = useLibraryStore((state) => state.loadMore)
  const openItem = useLibraryStore((state) => state.openItem)
  const toggleSelected = useLibraryStore((state) => state.toggleSelected)
  const setSelection = useLibraryStore((state) => state.setSelection)
  const bulk = useLibraryStore((state) => state.bulk)
  const [query, setQuery] = useState(filter.q)
  const debounced = useDebounced(query, 250)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(640)
  const [bulkTag, setBulkTag] = useState('')

  useEffect(() => {
    if (debounced !== filter.q) setFilter({ q: debounced })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const onScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    setScrollTop(element.scrollTop)
    if (element.scrollTop + element.clientHeight > element.scrollHeight - ROW_HEIGHT * 4) void loadMore()
  }, [loadMore])

  // Only the visible window is rendered, so a library of thousands of items
  // costs the same as one screen of rows.
  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const end = Math.min(items.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN)
  const windowed = useMemo(() => items.slice(start, end), [items, start, end])
  const allSelected = items.length > 0 && selectedIds.length === items.length

  return (
    <div className="flex h-[calc(100vh-9rem)] min-h-[28rem] flex-col">
      <div className="space-y-2 pb-2">
        <label className="flex items-center gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 focus-within:ring-1 focus-within:ring-primary">
          <Search className="size-3.5 text-muted-foreground" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search saved answers, notes, and excerpts" aria-label="Search Collections" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search"><X className="size-3.5 text-muted-foreground" /></button>}
        </label>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <select value={filter.kind ?? ''} onChange={(event) => setFilter({ kind: (event.target.value || null) as LibraryFilter['kind'] })} aria-label="Item type" className="rounded-md border border-border bg-background px-1.5 py-1">
            <option value="">All types</option>
            <option value="answer">Answers</option>
            <option value="research">Research reports</option>
            <option value="passage">Passages</option>
            <option value="source">Sources</option>
            <option value="sources">Source groups</option>
            <option value="search">Search results</option>
            <option value="note">Notes</option>
          </select>
          <select value={filter.sourceType ?? ''} onChange={(event) => setFilter({ sourceType: (event.target.value || null) as LibraryFilter['sourceType'] })} aria-label="Source type" className="rounded-md border border-border bg-background px-1.5 py-1">
            <option value="">Any source</option>
            <option value="web">Web</option>
            <option value="local">Local files</option>
            <option value="history">Browser history</option>
          </select>
          <select
            value={String(DATE_RANGES.find((range) => range.days != null && filter.from != null && Math.abs(Date.now() - range.days * 86_400_000 - filter.from) < 86_400_000 * 2)?.days ?? '')}
            onChange={(event) => setFilter({ from: event.target.value ? Date.now() - Number(event.target.value) * 86_400_000 : null })}
            aria-label="Saved date"
            className="rounded-md border border-border bg-background px-1.5 py-1"
          >
            {DATE_RANGES.map((range) => <option key={range.label} value={range.days ?? ''}>{range.label}</option>)}
          </select>
          <select value={filter.sort} onChange={(event) => setFilter({ sort: event.target.value as LibraryFilter['sort'] })} aria-label="Sort" className="rounded-md border border-border bg-background px-1.5 py-1">
            <option value="updated">Recently updated</option>
            <option value="created">Recently saved</option>
            <option value="title">Title</option>
          </select>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground" aria-live="polite">{loading ? 'Loading…' : `${total} item${total === 1 ? '' : 's'}`}</span>
        </div>
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/[0.05] px-2 py-1.5 text-[11px]" role="toolbar" aria-label="Bulk actions">
            <span className="font-medium">{selectedIds.length} selected</span>
            <select defaultValue="" onChange={(event) => { if (event.target.value) void bulk('add-to-collection', { collectionId: event.target.value }); event.target.value = '' }} aria-label="Add selected to collection" className="rounded border border-border bg-background px-1 py-0.5">
              <option value="">Add to collection…</option>
              {collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
            </select>
            {filter.collectionId && <button type="button" className="hover:underline" onClick={() => void bulk('remove-from-collection', { collectionId: filter.collectionId! })}>Remove from this collection</button>}
            <form className="inline-flex items-center gap-1" onSubmit={(event) => { event.preventDefault(); if (bulkTag.trim()) void bulk('tag', { tag: bulkTag.trim() }).then(() => setBulkTag('')) }}>
              <Tag className="size-3" /><input value={bulkTag} onChange={(event) => setBulkTag(event.target.value)} placeholder="tag" aria-label="Tag selected" className="w-16 rounded border border-border bg-background px-1 py-0.5" />
            </form>
            <button type="button" className="hover:underline" onClick={() => void bulk('pin')}>Pin</button>
            {filter.status === 'active' && <button type="button" className="hover:underline" onClick={() => void bulk('archive')}>Archive</button>}
            {filter.status !== 'active' && <button type="button" className="hover:underline" onClick={() => void bulk('restore')}><ArchiveRestore className="inline size-3" /> Restore</button>}
            {filter.status !== 'trashed' && <button type="button" className="text-destructive hover:underline" onClick={() => void bulk('trash')}>Move to trash</button>}
            {filter.status === 'trashed' && <button type="button" className="text-destructive hover:underline" onClick={() => { if (window.confirm(`Permanently delete ${selectedIds.length} item(s)? This cannot be undone. Original files are never touched.`)) void bulk('delete') }}>Delete permanently</button>}
            <button type="button" className="ml-auto text-muted-foreground" onClick={() => setSelection([])}>Clear</button>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-b border-border/50 px-1 pb-1 text-[10px] text-muted-foreground">
        <input type="checkbox" checked={allSelected} onChange={() => setSelection(allSelected ? [] : items.map((item) => item.id))} aria-label="Select all loaded items" className="size-3.5" />
        <span>Select loaded</span>
      </div>
      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto" role="list" aria-busy={loading}>
        {loading && items.length === 0 ? (
          <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Loading saved knowledge…</div>
        ) : items.length === 0 ? (
          <EmptyLibrary filter={filter} />
        ) : (
          <div style={{ height: items.length * ROW_HEIGHT + (nextCursor ? ROW_HEIGHT : 0) }} className="relative">
            {windowed.map((item, offset) => {
              const index = start + offset
              return (
                <div key={item.id} role="listitem" style={{ position: 'absolute', top: index * ROW_HEIGHT, left: 0, right: 0, height: ROW_HEIGHT }} className="py-1">
                  <LibraryRow
                    item={item}
                    active={item.id === activeItemId}
                    selected={selectedIds.includes(item.id)}
                    onToggle={() => toggleSelected(item.id)}
                    onOpen={() => {
                      void openItem(item.id)
                      window.history.replaceState(null, '', `#/library/item/${encodeURIComponent(item.id)}`)
                    }}
                  />
                </div>
              )
            })}
            {loadingMore && <p className="absolute bottom-2 left-0 right-0 text-center text-[11px] text-muted-foreground">Loading more…</p>}
          </div>
        )}
      </div>
    </div>
  )
}

function EmptyLibrary({ filter }: { filter: LibraryFilter }) {
  const blank = !filter.q && !filter.collectionId && !filter.tag && filter.status === 'active' && !filter.kind && !filter.sourceType && !filter.pinned && !filter.answerStatus
  return (
    <div className="m-2 rounded-2xl border border-dashed border-border/70 p-6 text-center">
      <Library className="mx-auto size-6 text-muted-foreground/60" />
      <p className="mt-2 text-sm font-medium">{blank ? 'Nothing saved yet' : 'No saved items match'}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {blank
          ? 'Ask a question, then use Save (Ctrl+S) on the answer, select a passage to save just that part, or bookmark individual sources.'
          : filter.status === 'trashed' ? 'The trash is empty.' : 'Try fewer filters or a different search.'}
      </p>
    </div>
  )
}

function LibraryRow({ item, active, selected, onToggle, onOpen }: { item: LibraryItemSummary; active: boolean; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  const badge = statusBadge(item)
  return (
    <div className={cn('flex h-full gap-2 rounded-xl border px-2.5 py-2 transition-colors', active ? 'border-primary/50 bg-primary/[0.05]' : 'border-border/55 hover:border-primary/30')}>
      <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${item.title}`} className="mt-1 size-3.5 shrink-0" />
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5">
          {item.pinned && <Pin className="size-3 shrink-0 text-primary" aria-label="Pinned" />}
          <span className="truncate text-[13px] font-semibold leading-tight">{item.title}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-muted-foreground">{item.preview || item.notePreview || item.question}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-muted-foreground">
          <span>{item.kind}</span>
          {badge && <span className={cn('rounded border px-1 normal-case tracking-normal', TONE[badge.tone])}>{badge.label}</span>}
          {item.excerptCount > 0 && <span>{item.excerptCount} excerpts</span>}
          {item.sourceTypes.includes('web') && <Globe2 className="size-2.5" aria-label="web sources" />}
          {item.sourceTypes.includes('local') && <BookOpenText className="size-2.5" aria-label="local sources" />}
          {item.sourceTypes.includes('history') && <History className="size-2.5" aria-label="history sources" />}
          <span>{formatDate(item.capturedAt)}</span>
          {item.collections.slice(0, 2).map((collection) => <span key={collection.id} className="normal-case tracking-normal text-primary/80">{collection.name}</span>)}
        </span>
      </button>
    </div>
  )
}
