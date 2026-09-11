import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  Check,
  ChevronDown,
  ExternalLink,
  FileCode,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  History,
  Info,
  Link2,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Tag as TagIcon,
  Trash2,
  Unlink,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryStore } from '@/stores/library-store'
import { useAppStore } from '@/stores/app-store'
import { markdownComponents, remarkCitations } from '@/lib/markdown-components'
import { formatDate, statusBadge } from './LibraryWorkspace'
import { cn } from '@/lib/utils'
import type {
  LibraryItemDetail,
} from '../../../shared/library-types'

const BADGE_TONE: Record<'ok' | 'warn' | 'bad' | 'muted', string> = {
  ok: 'border-primary/30 text-primary bg-primary/[0.05]',
  warn: 'border-[oklch(0.68_0.13_75/0.45)] text-[oklch(0.6_0.13_75)] bg-[oklch(0.68_0.13_75/0.08)]',
  bad: 'border-destructive/40 text-destructive bg-destructive/[0.05]',
  muted: 'border-border text-muted-foreground bg-muted/40',
}

type LocalExcerptState =
  | { state: 'unchanged' | 'changed'; currentText?: string; modifiedAt?: number | null; reason?: string }
  | { state: 'missing' | 'unauthorized' | 'unavailable' | 'not-checked'; reason?: string; movedTo?: string[] }

type VersionDetail = {
  version: number
  markdown: string
  kind: string
  citationStyle: string
  reason: string
  createdAt: number
  citationMap: Record<string, string>
}

type RelatedSuggestion = {
  itemId: string
  title: string
  reason: string
  score: number
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init?.headers,
  })
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) {
    const error = new Error(data.error ?? `Request failed (${response.status})`)
    throw error
  }
  return data
}

export function LibraryItemDetailView({ onClose }: { onClose: () => void }) {
  const activeItem = useLibraryStore((state) => state.activeItem)
  const activeLoading = useLibraryStore((state) => state.activeLoading)
  const conflict = useLibraryStore((state) => state.conflict)
  const reloadActive = useLibraryStore((state) => state.reloadActive)

  if (activeLoading) {
    return <DetailSkeleton onClose={onClose} />
  }

  if (!activeItem) {
    return (
      <div className="flex h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-border/70 p-6 text-center">
        <FileText className="size-8 text-muted-foreground/40" />
        <p className="mt-3 text-sm font-medium">No item selected</p>
        <p className="mt-1 text-xs text-muted-foreground">Select an item from the list to view its details.</p>
        <Button variant="outline" size="sm" onClick={onClose} className="mt-4">Close</Button>
      </div>
    )
  }

  return (
    <article className="space-y-6 pb-16">
      {conflict && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{conflict}</span>
          </div>
          <Button size="xs" variant="outline" onClick={() => void reloadActive()} className="gap-1 border-destructive/40 hover:bg-destructive/20">
            <RefreshCw className="size-3" /> Reload
          </Button>
        </div>
      )}

      <ItemHeader item={activeItem} onClose={onClose} />
      <ItemActions item={activeItem} onClose={onClose} />
      <ItemMemberships item={activeItem} />
      <ItemTags item={activeItem} />
      <ItemNote item={activeItem} />
      <ItemBodySection item={activeItem} />
      <ItemVersions item={activeItem} />
      <ItemEvidenceLedger item={activeItem} />
      <ItemCollapsibleSections item={activeItem} />
      <ItemLinks item={activeItem} />
    </article>
  )
}

function DetailSkeleton({ onClose }: { onClose: () => void }) {
  return (
    <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading item details">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2 flex-1">
          <Skeleton className="h-6 w-3/4 rounded-lg" />
          <div className="flex gap-2">
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-20 rounded-full" />
            <Skeleton className="h-4 w-24 rounded-full" />
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
          <X className="size-4" />
        </Button>
      </div>

      <div className="flex gap-2 border-y border-border/50 py-3">
        <Skeleton className="h-8 w-20 rounded-md" />
        <Skeleton className="h-8 w-24 rounded-md" />
        <Skeleton className="h-8 w-20 rounded-md" />
      </div>

      <div className="space-y-2">
        <Skeleton className="h-4 w-1/4 rounded" />
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>

      <div className="space-y-2">
        <Skeleton className="h-4 w-1/3 rounded" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </div>
  )
}

function ItemHeader({ item, onClose }: { item: LibraryItemDetail; onClose: () => void }) {
  const updateItem = useLibraryStore((state) => state.updateItem)
  const [isEditingTitle, setIsEditingTitle] = useState(false)
  const [titleInput, setTitleInput] = useState(item.title)
  const [titleStatus, setTitleStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')

  useEffect(() => {
    setTitleInput(item.title)
    setIsEditingTitle(false)
  }, [item.id, item.title])

  const handleSaveTitle = useCallback(async () => {
    const trimmed = titleInput.trim()
    if (!trimmed) {
      setTitleInput(item.title)
      setIsEditingTitle(false)
      return
    }
    if (trimmed === item.title) {
      setIsEditingTitle(false)
      return
    }

    setTitleStatus('saving')
    try {
      const res = await updateItem(item.id, { title: trimmed })
      if (res) {
        setTitleStatus('saved')
        setTimeout(() => setTitleStatus('idle'), 2000)
      } else {
        setTitleStatus('failed')
      }
    } catch {
      setTitleStatus('failed')
    }
    setIsEditingTitle(false)
  }, [item.id, item.title, titleInput, updateItem])

  const statusInfo = useMemo(() => statusBadge(item), [item])

  return (
    <header className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {isEditingTitle ? (
            <div className="flex items-center gap-2">
              <Input
                autoFocus
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleSaveTitle()
                  } else if (e.key === 'Escape') {
                    setTitleInput(item.title)
                    setIsEditingTitle(false)
                  }
                }}
                onBlur={() => void handleSaveTitle()}
                className="text-base font-semibold"
                aria-label="Edit title"
              />
              <Button size="xs" variant="ghost" onClick={() => void handleSaveTitle()}>
                <Check className="size-3.5" />
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setTitleInput(item.title)
                  setIsEditingTitle(false)
                }}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          ) : (
            <div className="group flex items-center gap-2">
              <h2
                onClick={() => setIsEditingTitle(true)}
                title="Click to edit title"
                className="cursor-pointer text-lg font-semibold tracking-tight text-foreground transition-colors hover:text-primary"
              >
                {item.title || 'Untitled item'}
              </h2>
              <button
                type="button"
                onClick={() => setIsEditingTitle(true)}
                aria-label="Edit title"
                className="opacity-0 transition-opacity group-hover:opacity-100 text-muted-foreground hover:text-foreground"
              >
                <Pencil className="size-3.5" />
              </button>
            </div>
          )}

          {titleStatus === 'saving' && (
            <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Saving title...
            </p>
          )}
          {titleStatus === 'saved' && (
            <p className="mt-1 flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              <Check className="size-3" /> Title saved
            </p>
          )}
          {titleStatus === 'failed' && (
            <p className="mt-1 flex items-center gap-1 text-[11px] text-destructive">
              <AlertCircle className="size-3" /> Failed to save title
            </p>
          )}
        </div>

        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close detail view">
          <X className="size-4" />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {statusInfo && (
          <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', BADGE_TONE[statusInfo.tone])}>
            {statusInfo.label}
          </span>
        )}
        <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          Origin: {item.origin}
        </span>
        <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          Kind: {item.kind}
        </span>
        <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          Preset: {item.preset}
        </span>
        {item.status === 'archived' && (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
            Archived
          </span>
        )}
        {item.status === 'trashed' && (
          <span className="rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[10px] font-medium text-destructive">
            In Trash
          </span>
        )}
        {item.pinned && (
          <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
            <Pin className="size-2.5" /> Pinned
          </span>
        )}
        <span className="text-[10px] text-muted-foreground">
          Captured {formatDate(item.capturedAt)}
        </span>
      </div>
    </header>
  )
}

function ItemActions({ item, onClose }: { item: LibraryItemDetail; onClose: () => void }) {
  const updateItem = useLibraryStore((state) => state.updateItem)
  const deleteItem = useLibraryStore((state) => state.deleteItem)
  const [confirmPermanent, setConfirmPermanent] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const handleTogglePin = () => {
    void updateItem(item.id, { pinned: !item.pinned })
  }

  const handleToggleArchive = () => {
    const nextStatus = item.status === 'archived' ? 'active' : 'archived'
    void updateItem(item.id, { status: nextStatus })
  }

  const handleTrash = () => {
    void deleteItem(item.id, false)
  }

  const handlePermanentDelete = async () => {
    setIsDeleting(true)
    const result = await deleteItem(item.id, true)
    setIsDeleting(false)
    setConfirmPermanent(false)
    if (result && typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(
        `Item permanently deleted. ${result.evidenceDeleted} evidence item(s) deleted; ${result.evidenceShared} shared evidence item(s) retained by other items were kept.`
      )
    }
  }

  const handleAskAgain = () => {
    useAppStore.getState().setVersionTarget({ itemId: item.id, title: item.title })
    useAppStore.setState({ query: item.question || item.title })
    useAppStore.getState().setView('search')
    onClose()
  }

  return (
    <div className="space-y-2 border-y border-border/60 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={item.pinned ? 'secondary' : 'outline'}
          size="sm"
          onClick={handleTogglePin}
          className="h-8 gap-1.5 text-xs"
        >
          {item.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {item.pinned ? 'Unpin' : 'Pin'}
        </Button>

        <Button
          variant="outline"
          size="sm"
          onClick={handleToggleArchive}
          className="h-8 gap-1.5 text-xs"
        >
          {item.status === 'archived' ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
          {item.status === 'archived' ? 'Restore' : 'Archive'}
        </Button>

        {item.status !== 'trashed' ? (
          <Button
            variant="outline"
            size="sm"
            onClick={handleTrash}
            className="h-8 gap-1.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-3.5" /> Trash
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void updateItem(item.id, { status: 'active' })}
            className="h-8 gap-1.5 text-xs"
          >
            <ArchiveRestore className="size-3.5" /> Restore from Trash
          </Button>
        )}

        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirmPermanent(true)}
          className="h-8 gap-1.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          Delete permanently
        </Button>

        <div className="ml-auto">
          <Button
            variant="default"
            size="sm"
            onClick={handleAskAgain}
            className="h-8 gap-1.5 text-xs"
          >
            <RotateCw className="size-3.5" /> Ask again
          </Button>
        </div>
      </div>

      {confirmPermanent && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/[0.06] p-3 text-xs space-y-2" role="alertdialog">
          <p className="font-semibold text-destructive">Permanently delete this saved item?</p>
          <p className="text-muted-foreground">
            This action cannot be undone. Evidence shared with other saved items will be preserved, and local source files are never modified.
          </p>
          <div className="flex gap-2 pt-1">
            <Button
              variant="destructive"
              size="xs"
              disabled={isDeleting}
              onClick={() => void handlePermanentDelete()}
              className="gap-1"
            >
              {isDeleting ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
              Confirm permanent delete
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={isDeleting}
              onClick={() => setConfirmPermanent(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function ItemMemberships({ item }: { item: LibraryItemDetail }) {
  const collections = useLibraryStore((state) => state.collections)
  const setMembership = useLibraryStore((state) => state.setMembership)
  const moveItem = useLibraryStore((state) => state.moveItem)
  const createCollection = useLibraryStore((state) => state.createCollection)

  const [isAdding, setIsAdding] = useState(false)
  const [isMoving, setIsMoving] = useState(false)
  const [moveFromId, setMoveFromId] = useState<string>('')
  const [moveToId, setMoveToId] = useState<string>('')
  const [isCreating, setIsCreating] = useState(false)
  const [newCollectionName, setNewCollectionName] = useState('')

  const availableCollections = useMemo(() => {
    const activeIds = new Set(item.collections.map((c) => c.id))
    return collections.filter((c) => !activeIds.has(c.id))
  }, [collections, item.collections])

  const handleAddMembership = async (collectionId: string) => {
    if (!collectionId) return
    await setMembership(item.id, collectionId, true)
    setIsAdding(false)
  }

  const handleRemoveMembership = async (collectionId: string) => {
    await setMembership(item.id, collectionId, false)
  }

  const handleExecuteMove = async () => {
    if (!moveToId) return
    await moveItem(item.id, moveFromId || null, moveToId)
    setIsMoving(false)
    setMoveFromId('')
    setMoveToId('')
  }

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newCollectionName.trim()
    if (!trimmed) return
    const created = await createCollection(trimmed)
    if (created) {
      await setMembership(item.id, created.id, true)
      setNewCollectionName('')
      setIsCreating(false)
    }
  }

  return (
    <section className="space-y-2.5" aria-labelledby="memberships-heading">
      <div className="flex items-center justify-between">
        <h3 id="memberships-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Collections
        </h3>
        <div className="flex items-center gap-2">
          {item.collections.length > 0 && (
            <button
              type="button"
              onClick={() => setIsMoving(!isMoving)}
              className="text-[11px] text-muted-foreground hover:text-foreground"
            >
              {isMoving ? 'Cancel move' : 'Move...'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsAdding(!isAdding)}
            className="text-[11px] text-primary hover:underline"
          >
            {isAdding ? 'Done' : '+ Add to collection'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {item.collections.length === 0 && (
          <span className="text-xs italic text-muted-foreground">Not filed into any collections</span>
        )}
        {item.collections.map((col) => (
          <span
            key={col.id}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2 py-1 text-xs"
          >
            <Folder className="size-3 text-primary/70" />
            <span className="font-medium">{col.name}</span>
            <button
              type="button"
              onClick={() => void handleRemoveMembership(col.id)}
              aria-label={`Remove from collection ${col.name}`}
              className="ml-0.5 text-muted-foreground hover:text-destructive"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>

      {isAdding && (
        <div className="rounded-xl border border-border/70 bg-muted/20 p-3 space-y-3">
          {availableCollections.length > 0 ? (
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Select an existing collection:</p>
              <div className="flex flex-wrap gap-1.5">
                {availableCollections.map((col) => (
                  <Button
                    key={col.id}
                    variant="outline"
                    size="xs"
                    onClick={() => void handleAddMembership(col.id)}
                    className="gap-1 text-xs"
                  >
                    <Plus className="size-3" /> {col.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Item is already in all available collections.</p>
          )}

          <div className="border-t border-border/50 pt-2">
            {!isCreating ? (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setIsCreating(true)}
                className="gap-1 text-xs text-primary"
              >
                <FolderPlus className="size-3" /> Create new collection
              </Button>
            ) : (
              <form onSubmit={handleCreateCollection} className="flex gap-2">
                <Input
                  autoFocus
                  placeholder="New collection name"
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  className="h-8 text-xs"
                  aria-label="New collection name"
                />
                <Button type="submit" size="sm" className="h-8 text-xs">Create & Add</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setIsCreating(false)} className="h-8 text-xs">Cancel</Button>
              </form>
            )}
          </div>
        </div>
      )}

      {isMoving && item.collections.length > 0 && (
        <div className="rounded-xl border border-border/70 bg-muted/20 p-3 space-y-2">
          <p className="text-xs font-medium">Move item between collections:</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={moveFromId}
              onChange={(e) => setMoveFromId(e.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs"
              aria-label="Source collection"
            >
              <option value="">Move from (all / current)</option>
              {item.collections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <ArrowRight className="size-3 text-muted-foreground" />
            <select
              value={moveToId}
              onChange={(e) => setMoveToId(e.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs"
              aria-label="Target destination collection"
            >
              <option value="">Select destination</option>
              {collections
                .filter((c) => c.id !== moveFromId)
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </select>
            <Button
              size="xs"
              disabled={!moveToId}
              onClick={() => void handleExecuteMove()}
            >
              Move
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}

function ItemTags({ item }: { item: LibraryItemDetail }) {
  const updateItem = useLibraryStore((state) => state.updateItem)
  const storeTags = useLibraryStore((state) => state.tags)
  const [tagInput, setTagInput] = useState('')
  const [isEditing, setIsEditing] = useState(false)

  const handleAddTag = async (tagName: string) => {
    const clean = tagName.trim().replace(/^#/, '').toLowerCase()
    if (!clean) return
    if (item.tags.includes(clean)) {
      setTagInput('')
      return
    }
    await updateItem(item.id, { tags: [...item.tags, clean] })
    setTagInput('')
  }

  const handleRemoveTag = async (tagName: string) => {
    await updateItem(item.id, { tags: item.tags.filter((t) => t !== tagName) })
  }

  const suggestedTags = useMemo(() => {
    const existing = new Set(item.tags)
    return storeTags.filter((entry) => !existing.has(entry.tag)).slice(0, 6)
  }, [storeTags, item.tags])

  return (
    <section className="space-y-2.5" aria-labelledby="tags-heading">
      <div className="flex items-center justify-between">
        <h3 id="tags-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Tags
        </h3>
        <button
          type="button"
          onClick={() => setIsEditing(!isEditing)}
          className="text-[11px] text-primary hover:underline"
        >
          {isEditing ? 'Done' : '+ Edit tags'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {item.tags.length === 0 && (
          <span className="text-xs italic text-muted-foreground">No tags</span>
        )}
        {item.tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/30 px-2.5 py-0.5 text-xs text-foreground"
          >
            <TagIcon className="size-2.5 text-muted-foreground" />
            <span>#{tag}</span>
            <button
              type="button"
              onClick={() => void handleRemoveTag(tag)}
              aria-label={`Remove tag ${tag}`}
              className="text-muted-foreground hover:text-destructive"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>

      {isEditing && (
        <div className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleAddTag(tagInput)
            }}
            className="flex gap-2"
          >
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="Add a tag..."
              className="h-8 text-xs"
              aria-label="Add tag name"
            />
            <Button type="submit" size="sm" className="h-8 text-xs">Add</Button>
          </form>

          {suggestedTags.length > 0 && (
            <div className="pt-1">
              <p className="mb-1 text-[11px] text-muted-foreground">Existing tags:</p>
              <div className="flex flex-wrap gap-1">
                {suggestedTags.map((entry) => (
                  <button
                    key={entry.tag}
                    type="button"
                    onClick={() => void handleAddTag(entry.tag)}
                    className="rounded-full border border-border/60 bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  >
                    +# {entry.tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function ItemNote({ item }: { item: LibraryItemDetail }) {
  const updateItem = useLibraryStore((state) => state.updateItem)
  const [noteText, setNoteText] = useState(item.note ?? '')
  const [noteStatus, setNoteStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')

  useEffect(() => {
    setNoteText(item.note ?? '')
  }, [item.id, item.note])

  const handleSaveNote = useCallback(async () => {
    const trimmed = noteText.trim()
    if (trimmed === (item.note ?? '').trim()) {
      return
    }

    setNoteStatus('saving')
    try {
      const res = await updateItem(item.id, { note: trimmed })
      if (res) {
        setNoteStatus('saved')
        setTimeout(() => setNoteStatus('idle'), 2500)
      } else {
        setNoteStatus('failed')
      }
    } catch {
      setNoteStatus('failed')
    }
  }, [item.id, item.note, noteText, updateItem])

  const isDirty = noteText.trim() !== (item.note ?? '').trim()

  return (
    <section className="space-y-2 rounded-xl border border-border/70 bg-card p-4 shadow-sm" aria-labelledby="note-heading">
      <div className="flex items-center justify-between">
        <div>
          <h3 id="note-heading" className="text-xs font-semibold uppercase tracking-wider text-foreground">
            Personal Note
          </h3>
          <p className="text-[11px] text-muted-foreground">
            Your private annotations for this item. Distinct from captured source text.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {noteStatus === 'saving' && (
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Saving...
            </span>
          )}
          {noteStatus === 'saved' && (
            <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              <Check className="size-3" /> Note saved
            </span>
          )}
          {noteStatus === 'failed' && (
            <span className="flex items-center gap-1 text-[11px] text-destructive">
              <AlertCircle className="size-3" /> Failed to save note
            </span>
          )}
          {isDirty && noteStatus === 'idle' && (
            <span className="text-[11px] text-amber-600 dark:text-amber-400">
              Unsaved changes (Ctrl+Enter to save)
            </span>
          )}
        </div>
      </div>

      <textarea
        value={noteText}
        onChange={(e) => {
          setNoteText(e.target.value)
          if (noteStatus !== 'idle') setNoteStatus('idle')
        }}
        onBlur={() => void handleSaveNote()}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault()
            void handleSaveNote()
          }
        }}
        rows={3}
        placeholder="Write a personal note or summary..."
        className="w-full resize-y rounded-lg border border-border bg-background/50 p-3 text-sm leading-relaxed outline-none transition-colors focus:border-primary focus:bg-background"
        aria-label="Personal note editor"
      />
    </section>
  )
}

function ItemBodySection({ item }: { item: LibraryItemDetail }) {
  const containerRef = useRef<HTMLDivElement>(null)

  const isFailedDraft = item.answerStatus === 'failed_draft'
  const isPartial = item.body.partial

  const handleCitationClick = useCallback((e: React.MouseEvent) => {
    const target = (e.target as HTMLElement).closest('[data-citation]')
    const label = target?.getAttribute('data-citation')
    if (!label) return

    const resolvedId = item.citationMap[label]
      || item.citationMap[label.toUpperCase()]
      || item.citationMap[label.toLowerCase()]
      || item.evidence.find((ev) => ev.label === label || ev.label === `[${label}]`)?.id

    if (resolvedId) {
      const card = document.getElementById(`evidence-${resolvedId}`)
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' })
        card.classList.add('ring-2', 'ring-primary', 'bg-primary/[0.06]')
        setTimeout(() => {
          card.classList.remove('ring-2', 'ring-primary', 'bg-primary/[0.06]')
        }, 2500)
      }
    }
  }, [item.citationMap, item.evidence])

  return (
    <section className="space-y-3" aria-labelledby="body-heading">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2">
        <h3 id="body-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Content Body (v{item.body.version})
        </h3>
        <div className="flex items-center gap-2">
          {isPartial && (
            <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Saved selection · partial context
            </span>
          )}
          <span className="text-[11px] text-muted-foreground font-mono">
            {item.body.citationStyle || 'brackets'}
          </span>
        </div>
      </div>

      {isFailedDraft && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive font-medium" role="alert">
          <AlertTriangle className="size-4 shrink-0" />
          <span>Failed draft · not evidence. This answer failed verification checks or was withheld.</span>
        </div>
      )}

      <div
        ref={containerRef}
        onClick={handleCitationClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            const target = (e.target as HTMLElement).closest('[data-citation]')
            if (target) {
              e.preventDefault()
              ;(target as HTMLElement).click()
            }
          }
        }}
        className="prose prose-sm dark:prose-invert max-w-none rounded-2xl border border-border/60 bg-card p-5 shadow-xs"
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath, remarkCitations]}
          rehypePlugins={[rehypeKatex]}
          components={markdownComponents}
        >
          {item.body.markdown || '*No markdown content recorded.*'}
        </ReactMarkdown>
      </div>
    </section>
  )
}

function ItemVersions({ item }: { item: LibraryItemDetail }) {
  const editBody = useLibraryStore((state) => state.editBody)
  const [isEditing, setIsEditing] = useState(false)
  const [editMarkdown, setEditMarkdown] = useState(item.body.markdown)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [viewingVersion, setViewingVersion] = useState<VersionDetail | null>(null)
  const [loadingVersionNumber, setLoadingVersionNumber] = useState<number | null>(null)

  useEffect(() => {
    setEditMarkdown(item.body.markdown)
    setIsEditing(false)
    setViewingVersion(null)
  }, [item.id, item.body.markdown])

  const handleSubmitNewVersion = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editMarkdown.trim() || editMarkdown === item.body.markdown) {
      setIsEditing(false)
      return
    }

    setIsSubmitting(true)
    const result = await editBody(item.id, editMarkdown)
    setIsSubmitting(false)
    if (result) {
      setIsEditing(false)
    }
  }

  const handleInspectVersion = async (versionNumber: number) => {
    setLoadingVersionNumber(versionNumber)
    try {
      const data = await apiFetch<{ version: VersionDetail }>(
        `/api/library/items/${encodeURIComponent(item.id)}/versions/${versionNumber}`
      )
      setViewingVersion(data.version)
    } catch (err) {
      console.error(err)
    } finally {
      setLoadingVersionNumber(null)
    }
  }

  return (
    <section className="space-y-3" aria-labelledby="versions-heading">
      <div className="flex items-center justify-between">
        <h3 id="versions-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Versions ({item.versions.length})
        </h3>
        <Button
          variant={isEditing ? 'ghost' : 'outline'}
          size="xs"
          onClick={() => {
            if (!isEditing) setEditMarkdown(item.body.markdown)
            setIsEditing(!isEditing)
          }}
          className="gap-1 text-xs"
        >
          {isEditing ? 'Cancel edit' : <><Pencil className="size-3" /> Edit as new version</>}
        </Button>
      </div>

      {isEditing && (
        <form onSubmit={handleSubmitNewVersion} className="space-y-3 rounded-xl border border-primary/40 bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-foreground">
              Editing as Version {item.versions.length + 1}
            </p>
            <span className="text-[11px] text-muted-foreground font-mono">Markdown enabled</span>
          </div>

          <textarea
            value={editMarkdown}
            onChange={(e) => setEditMarkdown(e.target.value)}
            rows={10}
            className="w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-xs leading-relaxed outline-none focus:border-primary"
            placeholder="Edit version markdown..."
            aria-label="New version markdown"
          />

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsEditing(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting || !editMarkdown.trim()}
              className="gap-1.5"
            >
              {isSubmitting ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              Save as new version
            </Button>
          </div>
        </form>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {item.versions.map((ver) => {
          const isCurrent = ver.version === item.body.version
          const isLoading = loadingVersionNumber === ver.version

          return (
            <div
              key={ver.version}
              className={cn(
                'group flex items-center justify-between rounded-xl border p-3 transition-colors text-xs',
                isCurrent ? 'border-primary/50 bg-primary/[0.03]' : 'border-border/60 bg-card hover:border-border'
              )}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-foreground">v{ver.version}</span>
                  {isCurrent && (
                    <span className="rounded-full bg-primary/10 px-1.5 py-0.2 text-[9px] font-medium text-primary">
                      current
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground">· {ver.kind}</span>
                </div>
                <p className="text-[11px] text-muted-foreground truncate">{ver.reason || 'No description recorded'}</p>
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                  <span>{formatDate(ver.createdAt)}</span>
                  <span>·</span>
                  <span>{ver.chars} chars</span>
                </div>
              </div>

              <Button
                variant="ghost"
                size="xs"
                disabled={isLoading}
                onClick={() => void handleInspectVersion(ver.version)}
                className="shrink-0 text-xs"
              >
                {isLoading ? <Loader2 className="size-3 animate-spin" /> : 'Inspect'}
              </Button>
            </div>
          )
        })}
      </div>

      {viewingVersion && (
        <div className="rounded-xl border border-border/80 bg-muted/10 p-4 space-y-3" role="dialog" aria-label="Version preview">
          <div className="flex items-center justify-between border-b border-border/50 pb-2">
            <div>
              <div className="flex items-center gap-2">
                <h4 className="font-semibold text-xs text-foreground">
                  Version {viewingVersion.version} Preview (Read-Only)
                </h4>
                {viewingVersion.version === item.body.version && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                    current
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Created {formatDate(viewingVersion.createdAt)} · {viewingVersion.reason}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setViewingVersion(null)}
              aria-label="Close version preview"
            >
              <X className="size-3.5" />
            </Button>
          </div>

          <div className="prose prose-sm dark:prose-invert max-w-none max-h-72 overflow-y-auto rounded-lg border border-border/50 bg-background p-4 text-xs">
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath, remarkCitations]}
              rehypePlugins={[rehypeKatex]}
              components={markdownComponents}
            >
              {viewingVersion.markdown}
            </ReactMarkdown>
          </div>
        </div>
      )}
    </section>
  )
}

function ItemEvidenceLedger({ item }: { item: LibraryItemDetail }) {
  const [comparisons, setComparisons] = useState<Record<string, { loading: boolean; result?: LocalExcerptState; error?: string }>>({})

  const handleCompareFile = async (evidenceId: string) => {
    setComparisons((prev) => ({ ...prev, [evidenceId]: { loading: true } }))
    try {
      const result = await apiFetch<LocalExcerptState>(`/api/library/evidence/${encodeURIComponent(evidenceId)}/current`)
      setComparisons((prev) => ({ ...prev, [evidenceId]: { loading: false, result } }))
    } catch (err) {
      setComparisons((prev) => ({
        ...prev,
        [evidenceId]: { loading: false, error: err instanceof Error ? err.message : 'Comparison failed' },
      }))
    }
  }

  return (
    <section className="space-y-3" aria-labelledby="evidence-heading">
      <div className="flex items-center justify-between">
        <h3 id="evidence-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Evidence Ledger ({item.evidence.length})
        </h3>
        <span className="text-[11px] text-muted-foreground">
          Grounding sources and pointers
        </span>
      </div>

      {item.evidence.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/60 p-6 text-center text-xs text-muted-foreground">
          No evidence records captured for this item.
        </div>
      ) : (
        <div className="space-y-3">
          {item.evidence.map((ev) => {
            const comparison = comparisons[ev.id]
            const lineRange = ev.startLine != null
              ? `L${ev.startLine}${ev.endLine != null ? `-${ev.endLine}` : ''}`
              : null

            return (
              <div
                key={ev.id}
                id={`evidence-${ev.id}`}
                className="rounded-xl border border-border/70 bg-card p-4 text-xs transition-all shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ev.label && (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                          [{ev.label}]
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        {ev.kind === 'web' && <Globe className="size-3 text-blue-500" />}
                        {ev.kind === 'local' && <FileCode className="size-3 text-emerald-500" />}
                        {ev.kind === 'history' && <History className="size-3 text-purple-500" />}
                        <span className="capitalize">{ev.kind}</span>
                      </span>
                      <span className="text-[10px] text-muted-foreground">· role: {ev.role}</span>
                      <span className="text-[10px] text-muted-foreground">· excerpt: {ev.excerptKind}</span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <h4 className="font-semibold text-foreground">
                        {ev.title || 'Untitled source'}
                      </h4>
                      {ev.url && (
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-muted-foreground hover:text-primary"
                          title="Open original URL"
                          aria-label={`Open ${ev.title} in new tab`}
                        >
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>

                    {ev.domain && (
                      <p className="text-[11px] text-muted-foreground">{ev.domain}</p>
                    )}

                    {ev.filePath && (
                      <p className="font-mono text-[11px] text-muted-foreground break-all">
                        {ev.filePath} {lineRange && <span className="text-primary font-semibold">({lineRange})</span>}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-1 text-[10px] text-muted-foreground shrink-0">
                    {ev.publishedDate && <span>Published {ev.publishedDate}</span>}
                    {ev.retrievedAt && <span>Retrieved {formatDate(ev.retrievedAt)}</span>}
                    {ev.sharedWith > 0 && (
                      <span className="font-medium text-primary">
                        also retained by {ev.sharedWith} item{ev.sharedWith === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3">
                  {ev.retainExcerpt && ev.excerpt ? (
                    <div className="rounded-lg border border-border/50 bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap max-h-48 overflow-y-auto">
                      {ev.excerpt}
                    </div>
                  ) : (
                    <p className="italic text-muted-foreground text-[11px]">
                      excerpt not retained (pointer only)
                    </p>
                  )}
                </div>

                {ev.kind === 'local' && ev.filePath && (
                  <div className="mt-3 border-t border-border/40 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={comparison?.loading}
                        onClick={() => void handleCompareFile(ev.id)}
                        className="gap-1 text-[11px]"
                      >
                        {comparison?.loading ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3" />
                        )}
                        Compare with current file
                      </Button>

                      {ev.hasSnapshot && (
                        <span className="text-[10px] text-muted-foreground">Snapshot preserved</span>
                      )}
                    </div>

                    {comparison?.error && (
                      <div className="mt-2 flex items-center gap-1.5 text-destructive text-[11px]">
                        <AlertCircle className="size-3 shrink-0" />
                        <span>{comparison.error}</span>
                      </div>
                    )}

                    {comparison?.result && (
                      <div className="mt-2 text-[11px]">
                        {comparison.result.state === 'unchanged' && (
                          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                            <Check className="size-3.5" />
                            <span>File unchanged on disk {comparison.result.modifiedAt ? `(${formatDate(comparison.result.modifiedAt)})` : ''}</span>
                          </div>
                        )}

                        {comparison.result.state === 'changed' && (
                          <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-200">
                            <div className="flex items-center gap-1.5 font-medium">
                              <AlertTriangle className="size-3.5" />
                              <span>File has changed since saved {comparison.result.modifiedAt ? `(${formatDate(comparison.result.modifiedAt)})` : ''}</span>
                            </div>
                            {comparison.result.currentText && (
                              <div>
                                <p className="font-semibold text-muted-foreground text-[10px]">Current file passage:</p>
                                <pre className="mt-1 max-h-28 overflow-y-auto rounded bg-black/10 dark:bg-black/30 p-2 font-mono text-[10px] whitespace-pre-wrap">
                                  {comparison.result.currentText}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}

                        {comparison.result.state === 'missing' && (
                          <div className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-destructive">
                            <div className="flex items-center gap-1.5 font-medium">
                              <AlertCircle className="size-3.5" />
                              <span>File missing</span>
                            </div>
                            <p className="text-muted-foreground">{comparison.result.reason}</p>
                            {comparison.result.movedTo && comparison.result.movedTo.length > 0 && (
                              <p className="font-mono text-[10px] text-primary">
                                Matching passage found in: {comparison.result.movedTo.join(', ')}
                              </p>
                            )}
                          </div>
                        )}

                        {comparison.result.state === 'unauthorized' && (
                          <div className="flex items-center gap-1.5 text-destructive">
                            <AlertCircle className="size-3.5" />
                            <span>{comparison.result.reason || 'Folder no longer authorized.'}</span>
                          </div>
                        )}

                        {(comparison.result.state === 'unavailable' || comparison.result.state === 'not-checked') && (
                          <div className="flex items-center gap-1.5 text-muted-foreground">
                            <Info className="size-3.5" />
                            <span>{comparison.result.reason || 'Comparison unavailable.'}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

function ItemCollapsibleSections({ item }: { item: LibraryItemDetail }) {
  return (
    <section className="space-y-2 pt-2" aria-labelledby="provenance-heading">
      <h3 id="provenance-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Technical Details & Provenance
      </h3>

      <div className="space-y-2">
        <CollapsibleRecordSection title="Research Trail" data={item.ledger} />
        <CollapsibleRecordSection title="Runtime Environment" data={item.runtime} />
        <CollapsibleRecordSection title="Scope" data={item.scope} />
        <CollapsibleOmissionsSection omissions={item.omissions} />
        <CollapsibleEffectsSection effects={item.effects} />
      </div>
    </section>
  )
}

function CollapsibleRecordSection({ title, data }: { title: string; data?: Record<string, unknown> | null }) {
  const count = data ? Object.keys(data).length : 0

  return (
    <details className="group rounded-xl border border-border/60 bg-muted/10 p-3 text-xs transition-colors open:bg-muted/20">
      <summary className="flex cursor-pointer items-center justify-between font-medium text-foreground select-none">
        <span>{title} ({count})</span>
        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180 text-muted-foreground" />
      </summary>
      <div className="mt-2.5 border-t border-border/40 pt-2">
        {!data || count === 0 ? (
          <p className="italic text-muted-foreground">not recorded</p>
        ) : (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
            {Object.entries(data).map(([key, val]) => (
              <div key={key} className="flex flex-col border-b border-border/30 pb-1.5 last:border-b-0">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{key}</dt>
                <dd className="mt-0.5 text-foreground break-all">
                  {val == null ? (
                    <span className="italic text-muted-foreground">null</span>
                  ) : typeof val === 'object' ? (
                    <pre className="max-h-28 overflow-y-auto rounded bg-muted/50 p-1 font-mono text-[10px]">
                      {JSON.stringify(val, null, 2)}
                    </pre>
                  ) : (
                    String(val)
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </details>
  )
}

function CollapsibleOmissionsSection({ omissions }: { omissions?: Array<{ field: string; reason: string }> }) {
  const count = omissions ? omissions.length : 0

  return (
    <details className="group rounded-xl border border-border/60 bg-muted/10 p-3 text-xs transition-colors open:bg-muted/20">
      <summary className="flex cursor-pointer items-center justify-between font-medium text-foreground select-none">
        <span>Omissions ({count})</span>
        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180 text-muted-foreground" />
      </summary>
      <div className="mt-2.5 border-t border-border/40 pt-2">
        {!omissions || count === 0 ? (
          <p className="italic text-muted-foreground">not recorded</p>
        ) : (
          <ul className="space-y-1.5">
            {omissions.map((om, index) => (
              <li key={index} className="flex items-start gap-2 rounded border border-border/40 bg-background/50 p-2">
                <span className="font-mono font-medium text-primary">{om.field}:</span>
                <span className="text-muted-foreground">{om.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}

function CollapsibleEffectsSection({ effects }: { effects?: string[] }) {
  const count = effects ? effects.length : 0

  return (
    <details className="group rounded-xl border border-border/60 bg-muted/10 p-3 text-xs transition-colors open:bg-muted/20">
      <summary className="flex cursor-pointer items-center justify-between font-medium text-foreground select-none">
        <span>Effects ({count})</span>
        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180 text-muted-foreground" />
      </summary>
      <div className="mt-2.5 border-t border-border/40 pt-2">
        {!effects || count === 0 ? (
          <p className="italic text-muted-foreground">not recorded</p>
        ) : (
          <ul className="space-y-1">
            {effects.map((eff, index) => (
              <li key={index} className="flex items-center gap-2 text-muted-foreground">
                <span className="size-1 rounded-full bg-primary" />
                <span>{eff}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}

function ItemLinks({ item }: { item: LibraryItemDetail }) {
  const unlinkItems = useLibraryStore((state) => state.unlinkItems)
  const linkItems = useLibraryStore((state) => state.linkItems)
  const openItem = useLibraryStore((state) => state.openItem)

  const [suggestions, setSuggestions] = useState<RelatedSuggestion[] | null>(null)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null)

  const groupedLinks = useMemo(() => {
    return {
      user: item.links.filter((l) => l.origin === 'user'),
      suggested: item.links.filter((l) => l.origin === 'suggested'),
      derived: item.links.filter((l) => l.origin === 'derived'),
    }
  }, [item.links])

  const handleFetchSuggestions = async () => {
    setLoadingSuggestions(true)
    setSuggestionsError(null)
    try {
      const data = await apiFetch<{ suggestions: RelatedSuggestion[] }>(
        `/api/library/items/${encodeURIComponent(item.id)}/related`
      )
      setSuggestions(data.suggestions)
    } catch (err) {
      setSuggestionsError(err instanceof Error ? err.message : 'Failed to fetch suggestions')
    } finally {
      setLoadingSuggestions(false)
    }
  }

  const handleLinkCandidate = async (otherId: string) => {
    await linkItems(item.id, otherId)
    setSuggestions((prev) => (prev ? prev.filter((s) => s.itemId !== otherId) : null))
  }

  return (
    <section className="space-y-3 pt-2" aria-labelledby="links-heading">
      <div className="flex items-center justify-between">
        <h3 id="links-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Connected Links ({item.links.length})
        </h3>
        <Button
          variant="outline"
          size="xs"
          disabled={loadingSuggestions}
          onClick={() => void handleFetchSuggestions()}
          className="gap-1 text-xs"
        >
          {loadingSuggestions ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3 text-primary" />}
          Suggestions
        </Button>
      </div>

      {item.links.length === 0 && !suggestions && (
        <p className="text-xs italic text-muted-foreground">No links connected to this item.</p>
      )}

      {groupedLinks.user.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-primary uppercase tracking-wider">User Created Links</p>
          <div className="space-y-1">
            {groupedLinks.user.map((link) => (
              <div
                key={link.itemId}
                className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/[0.02] px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => void openItem(link.itemId)}
                    className="font-medium text-foreground hover:text-primary hover:underline text-left truncate block max-w-full"
                  >
                    {link.title || link.itemId}
                  </button>
                  <p className="text-[10px] text-muted-foreground">relation: {link.relation} · {link.direction}</p>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void unlinkItems(item.id, link.itemId)}
                  className="gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  aria-label={`Unlink ${link.title}`}
                >
                  <Unlink className="size-3" /> Unlink
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {groupedLinks.suggested.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Suggested Links</p>
          <div className="space-y-1">
            {groupedLinks.suggested.map((link) => (
              <div
                key={link.itemId}
                className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => void openItem(link.itemId)}
                    className="font-medium text-foreground hover:text-primary hover:underline text-left truncate block max-w-full"
                  >
                    {link.title || link.itemId}
                  </button>
                  <p className="text-[10px] text-muted-foreground">relation: {link.relation} · {link.direction}</p>
                </div>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                  suggested
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {groupedLinks.derived.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Derived Links</p>
          <div className="space-y-1">
            {groupedLinks.derived.map((link) => (
              <div
                key={link.itemId}
                className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => void openItem(link.itemId)}
                    className="font-medium text-foreground hover:text-primary hover:underline text-left truncate block max-w-full"
                  >
                    {link.title || link.itemId}
                  </button>
                  <p className="text-[10px] text-muted-foreground">relation: {link.relation} · {link.direction}</p>
                </div>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                  derived
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {suggestionsError && (
        <p className="text-xs text-destructive">{suggestionsError}</p>
      )}

      {suggestions && (
        <div className="rounded-xl border border-primary/20 bg-muted/10 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-foreground">
              Related Suggestions ({suggestions.length})
            </p>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setSuggestions(null)}
              aria-label="Close suggestions"
            >
              <X className="size-3" />
            </Button>
          </div>

          {suggestions.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">No related suggestions found.</p>
          ) : (
            <div className="space-y-1.5">
              {suggestions.map((cand) => (
                <div
                  key={cand.itemId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background p-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => void openItem(cand.itemId)}
                      className="font-medium text-foreground hover:underline text-left truncate block max-w-full"
                    >
                      {cand.title}
                    </button>
                    <p className="text-[10px] text-muted-foreground">{cand.reason}</p>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => void handleLinkCandidate(cand.itemId)}
                    className="gap-1"
                  >
                    <Link2 className="size-3" /> Link
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
