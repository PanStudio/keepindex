import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { KEEPINDEX_STORAGE_KEYS } from '@/lib/storage-contract'
import { createId } from '@/lib/utils'
import { SAVE_PRESETS, type AnswerStatus, type SaveComponents, type SaveKind, type SavePreset } from '../../shared/library-policy'
import type {
  LibraryCollection,
  LibraryItemDetail,
  LibraryItemSummary,
  LibrarySaveRequest,
  LibraryStatus,
} from '../../shared/library-types'

export type LibraryFilter = {
  q: string
  collectionId: string | null
  tag: string | null
  status: LibraryStatus
  kind: SaveKind | null
  sourceType: 'web' | 'history' | 'local' | null
  pinned: boolean
  answerStatus: AnswerStatus | null
  from: number | null
  to: number | null
  sort: 'updated' | 'created' | 'title'
}

export type SaveOutcome = {
  key: string
  status: 'pending' | 'saved' | 'duplicate' | 'failed'
  message: string
  itemId?: string
  effects?: string[]
  at: number
}

export type LibraryView = { id: string; name: string; filter: Partial<LibraryFilter>; createdAt: number }

type BulkAction = 'archive' | 'restore' | 'trash' | 'delete' | 'pin' | 'unpin' | 'tag' | 'untag' | 'add-to-collection' | 'remove-from-collection'

export const DEFAULT_LIBRARY_FILTER: LibraryFilter = {
  q: '',
  collectionId: null,
  tag: null,
  status: 'active',
  kind: null,
  sourceType: null,
  pinned: false,
  answerStatus: null,
  from: null,
  to: null,
  sort: 'updated',
}

const LEGACY_COLLECTIONS_KEY = KEEPINDEX_STORAGE_KEYS.collections
const LEGACY_MIGRATED_KEY = 'keepindex-collections-v1-migrated'

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init?.headers,
  })
  const data = await response.json().catch(() => ({})) as T & { error?: string; current?: unknown }
  if (!response.ok) {
    const error = new Error(data.error ?? `Request failed (${response.status})`) as Error & { status?: number }
    error.status = response.status
    throw error
  }
  return data
}

function filterQuery(filter: LibraryFilter, cursor?: string | null): string {
  const params = new URLSearchParams()
  if (filter.q.trim()) params.set('q', filter.q.trim())
  if (filter.collectionId) params.set('collection', filter.collectionId)
  if (filter.tag) params.set('tag', filter.tag)
  params.set('status', filter.status)
  if (filter.kind) params.set('kind', filter.kind)
  if (filter.sourceType) params.set('sourceType', filter.sourceType)
  if (filter.pinned) params.set('pinned', 'true')
  if (filter.answerStatus) params.set('answerStatus', filter.answerStatus)
  if (filter.from != null) params.set('from', String(filter.from))
  if (filter.to != null) params.set('to', String(filter.to))
  params.set('sort', filter.sort)
  params.set('limit', '50')
  if (cursor) params.set('cursor', cursor)
  return params.toString()
}

let listGeneration = 0
/** Requests by idempotency key, so a failed save can be retried without duplication. */
const saveRequests = new Map<string, Omit<LibrarySaveRequest, 'clientRequestId'>>()

interface LibraryState {
  filter: LibraryFilter
  items: LibraryItemSummary[]
  total: number
  nextCursor: string | null
  loading: boolean
  loadingMore: boolean
  error: string | null
  collections: LibraryCollection[]
  tags: Array<{ tag: string; count: number }>
  views: LibraryView[]
  stats: Record<string, number> | null
  selectedIds: string[]
  activeItemId: string | null
  activeItem: LibraryItemDetail | null
  activeLoading: boolean
  conflict: string | null
  saves: Record<string, SaveOutcome>
  lastSave: SaveOutcome | null
  defaultPreset: SavePreset
  customComponents: SaveComponents
  defaultCollectionIds: string[]
  legacyMigration: { status: 'idle' | 'running' | 'done' | 'failed' | 'none'; message?: string }

  setFilter: (partial: Partial<LibraryFilter>) => void
  resetFilter: (partial?: Partial<LibraryFilter>) => void
  refresh: () => Promise<void>
  loadMore: () => Promise<void>
  loadSidebar: () => Promise<void>
  openItem: (id: string | null) => Promise<void>
  reloadActive: () => Promise<void>
  updateItem: (id: string, patch: { title?: string; note?: string; pinned?: boolean; tags?: string[]; status?: LibraryStatus }) => Promise<LibraryItemDetail | null>
  editBody: (id: string, markdown: string) => Promise<LibraryItemDetail | null>
  deleteItem: (id: string, permanent: boolean) => Promise<{ evidenceDeleted: number; evidenceShared: number } | null>
  bulk: (action: BulkAction, extra?: { tag?: string; collectionId?: string }) => Promise<void>
  toggleSelected: (id: string) => void
  setSelection: (ids: string[]) => void
  createCollection: (name: string, description?: string) => Promise<LibraryCollection | null>
  renameCollection: (id: string, name: string) => Promise<void>
  deleteCollection: (id: string) => Promise<void>
  setMembership: (itemId: string, collectionId: string, member: boolean) => Promise<void>
  moveItem: (itemId: string, fromCollectionId: string | null, toCollectionId: string) => Promise<void>
  linkItems: (fromId: string, toId: string) => Promise<void>
  unlinkItems: (fromId: string, toId: string) => Promise<void>
  saveView: (name: string) => Promise<void>
  deleteView: (id: string) => Promise<void>
  applyView: (view: LibraryView) => void
  save: (request: Omit<LibrarySaveRequest, 'clientRequestId'>, key?: string) => Promise<SaveOutcome>
  retrySave: (key: string) => Promise<SaveOutcome | null>
  addVersionFromCapture: (itemId: string, request: Pick<LibrarySaveRequest, 'capture' | 'preset' | 'components'>) => Promise<SaveOutcome>
  setDefaultPreset: (preset: SavePreset) => void
  setCustomComponents: (components: SaveComponents) => void
  setDefaultCollectionIds: (ids: string[]) => void
  emptyTrash: () => Promise<void>
  migrateLegacyBrowserSaves: () => Promise<void>
  dismissLastSave: () => void
}

function friendlyError(error: unknown): string {
  if (error instanceof TypeError) return 'KeepIndex is unreachable. Nothing was saved; try again when the local app is running.'
  return error instanceof Error ? error.message : 'Collections request failed.'
}

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set, get) => ({
      filter: DEFAULT_LIBRARY_FILTER,
      items: [],
      total: 0,
      nextCursor: null,
      loading: false,
      loadingMore: false,
      error: null,
      collections: [],
      tags: [],
      views: [],
      stats: null,
      selectedIds: [],
      activeItemId: null,
      activeItem: null,
      activeLoading: false,
      conflict: null,
      saves: {},
      lastSave: null,
      defaultPreset: 'complete',
      customComponents: SAVE_PRESETS.complete.components,
      defaultCollectionIds: [],
      legacyMigration: { status: 'idle' },

      setFilter: (partial) => {
        set((state) => ({ filter: { ...state.filter, ...partial }, selectedIds: [] }))
        void get().refresh()
      },

      resetFilter: (partial) => {
        set({ filter: { ...DEFAULT_LIBRARY_FILTER, ...(partial ?? {}) }, selectedIds: [] })
        void get().refresh()
      },

      refresh: async () => {
        const generation = ++listGeneration
        set({ loading: true, error: null })
        try {
          const data = await api<{ items: LibraryItemSummary[]; total: number; nextCursor: string | null }>(`/api/library/items?${filterQuery(get().filter)}`)
          // A slower response for an older filter must not overwrite a newer one.
          if (generation !== listGeneration) return
          set({ items: data.items, total: data.total, nextCursor: data.nextCursor, loading: false })
        } catch (error) {
          if (generation !== listGeneration) return
          set({ loading: false, error: friendlyError(error) })
        }
      },

      loadMore: async () => {
        const { nextCursor, loadingMore } = get()
        if (!nextCursor || loadingMore) return
        const generation = listGeneration
        set({ loadingMore: true })
        try {
          const data = await api<{ items: LibraryItemSummary[]; total: number; nextCursor: string | null }>(`/api/library/items?${filterQuery(get().filter, nextCursor)}`)
          if (generation !== listGeneration) return
          set((state) => {
            const known = new Set(state.items.map((item) => item.id))
            return {
              items: [...state.items, ...data.items.filter((item) => !known.has(item.id))],
              total: data.total,
              nextCursor: data.nextCursor,
              loadingMore: false,
            }
          })
        } catch (error) {
          set({ loadingMore: false, error: friendlyError(error) })
        }
      },

      loadSidebar: async () => {
        try {
          const [collections, tags, views, stats] = await Promise.all([
            api<{ collections: LibraryCollection[] }>('/api/library/collections'),
            api<{ tags: Array<{ tag: string; count: number }> }>('/api/library/tags'),
            api<{ views: LibraryView[] }>('/api/library/views'),
            api<{ stats: Record<string, number> }>('/api/library/stats'),
          ])
          set({ collections: collections.collections, tags: tags.tags, views: views.views, stats: stats.stats })
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      openItem: async (id) => {
        set({ activeItemId: id, activeItem: id && get().activeItem?.id === id ? get().activeItem : null, conflict: null })
        if (!id) return
        set({ activeLoading: true })
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(id)}`)
          if (get().activeItemId === id) set({ activeItem: data.item, activeLoading: false })
        } catch (error) {
          if (get().activeItemId === id) set({ activeLoading: false, error: friendlyError(error) })
        }
      },

      reloadActive: async () => {
        const id = get().activeItemId
        if (id) await get().openItem(id)
      },

      updateItem: async (id, patch) => {
        const current = get().activeItem?.id === id ? get().activeItem : null
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ ...patch, expectedRevision: current?.revision }),
          })
          set((state) => ({
            activeItem: state.activeItemId === id ? data.item : state.activeItem,
            items: state.items.map((item) => (item.id === id ? { ...item, ...data.item } : item)),
            conflict: null,
          }))
          if (patch.status && patch.status !== get().filter.status) {
            set((state) => ({ items: state.items.filter((item) => item.id !== id), total: Math.max(0, state.total - 1) }))
          }
          void get().loadSidebar()
          return data.item
        } catch (error) {
          if ((error as { status?: number }).status === 409) {
            set({ conflict: 'This item changed in another tab. The latest version is shown; reapply your edit.' })
            await get().openItem(id)
          } else {
            set({ error: friendlyError(error) })
          }
          return null
        }
      },

      editBody: async (id, markdown) => {
        const current = get().activeItem?.id === id ? get().activeItem : null
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(id)}/versions`, {
            method: 'POST',
            body: JSON.stringify({ markdown, expectedRevision: current?.revision }),
          })
          set({ activeItem: data.item, conflict: null })
          return data.item
        } catch (error) {
          if ((error as { status?: number }).status === 409) {
            set({ conflict: 'This item changed in another tab. The latest version is shown; reapply your edit.' })
            await get().openItem(id)
          } else {
            set({ error: friendlyError(error) })
          }
          return null
        }
      },

      deleteItem: async (id, permanent) => {
        try {
          const result = await api<{ evidenceDeleted: number; evidenceShared: number }>(
            `/api/library/items/${encodeURIComponent(id)}?permanent=${permanent ? 'true' : 'false'}`,
            { method: 'DELETE' }
          )
          set((state) => ({
            items: state.items.filter((item) => item.id !== id),
            total: Math.max(0, state.total - 1),
            activeItemId: state.activeItemId === id ? null : state.activeItemId,
            activeItem: state.activeItemId === id ? null : state.activeItem,
            selectedIds: state.selectedIds.filter((selected) => selected !== id),
          }))
          void get().loadSidebar()
          return result
        } catch (error) {
          set({ error: friendlyError(error) })
          return null
        }
      },

      bulk: async (action, extra) => {
        const ids = get().selectedIds
        if (ids.length === 0) return
        try {
          await api('/api/library/bulk', { method: 'POST', body: JSON.stringify({ ids, action, ...extra }) })
          set({ selectedIds: [] })
          await Promise.all([get().refresh(), get().loadSidebar(), get().reloadActive()])
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      toggleSelected: (id) => set((state) => ({
        selectedIds: state.selectedIds.includes(id) ? state.selectedIds.filter((selected) => selected !== id) : [...state.selectedIds, id],
      })),

      setSelection: (ids) => set({ selectedIds: ids }),

      createCollection: async (name, description) => {
        try {
          const data = await api<{ collection: LibraryCollection }>('/api/library/collections', {
            method: 'POST',
            body: JSON.stringify({ name, description }),
          })
          await get().loadSidebar()
          return data.collection
        } catch (error) {
          set({ error: friendlyError(error) })
          return null
        }
      },

      renameCollection: async (id, name) => {
        const current = get().collections.find((collection) => collection.id === id)
        try {
          await api(`/api/library/collections/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name, expectedRevision: current?.revision }) })
          await Promise.all([get().loadSidebar(), get().refresh(), get().reloadActive()])
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      deleteCollection: async (id) => {
        try {
          await api(`/api/library/collections/${encodeURIComponent(id)}`, { method: 'DELETE' })
          if (get().filter.collectionId === id) get().setFilter({ collectionId: null })
          await Promise.all([get().loadSidebar(), get().refresh(), get().reloadActive()])
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      setMembership: async (itemId, collectionId, member) => {
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(itemId)}/collections`, {
            method: 'POST',
            body: JSON.stringify({ collectionId, member }),
          })
          set((state) => ({ activeItem: state.activeItemId === itemId ? data.item : state.activeItem }))
          await Promise.all([get().loadSidebar(), get().refresh()])
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      moveItem: async (itemId, fromCollectionId, toCollectionId) => {
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(itemId)}/move`, {
            method: 'POST',
            body: JSON.stringify({ from: fromCollectionId, to: toCollectionId }),
          })
          set((state) => ({ activeItem: state.activeItemId === itemId ? data.item : state.activeItem }))
          await Promise.all([get().loadSidebar(), get().refresh()])
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      linkItems: async (fromId, toId) => {
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(fromId)}/links`, {
            method: 'POST',
            body: JSON.stringify({ toItemId: toId }),
          })
          set((state) => ({ activeItem: state.activeItemId === fromId ? data.item : state.activeItem }))
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      unlinkItems: async (fromId, toId) => {
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(fromId)}/links/${encodeURIComponent(toId)}`, { method: 'DELETE' })
          set((state) => ({ activeItem: state.activeItemId === fromId ? data.item : state.activeItem }))
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      saveView: async (name) => {
        const { filter } = get()
        try {
          await api('/api/library/views', {
            method: 'POST',
            body: JSON.stringify({ name, filter: Object.fromEntries(Object.entries({ ...filter, collection: filter.collectionId, collectionId: undefined }).filter(([, value]) => value != null && value !== '' && value !== false)) }),
          })
          await get().loadSidebar()
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      deleteView: async (id) => {
        try {
          await api(`/api/library/views/${encodeURIComponent(id)}`, { method: 'DELETE' })
          await get().loadSidebar()
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      applyView: (view) => {
        const raw = view.filter as Partial<LibraryFilter> & { collectionId?: string | null }
        get().resetFilter({
          q: raw.q ?? '',
          collectionId: raw.collectionId ?? null,
          tag: raw.tag ?? null,
          status: raw.status ?? 'active',
          kind: raw.kind ?? null,
          sourceType: raw.sourceType ?? null,
          pinned: raw.pinned ?? false,
          answerStatus: raw.answerStatus ?? null,
          from: raw.from ?? null,
          to: raw.to ?? null,
          sort: raw.sort ?? 'updated',
        })
      },

      save: async (request, key) => {
        // The idempotency key is reused on retry, so a network failure after
        // the server committed cannot create a second copy.
        const saveKey = key ?? createId()
        saveRequests.set(saveKey, request)
        const pending: SaveOutcome = { key: saveKey, status: 'pending', message: 'Saving…', at: Date.now() }
        set((state) => ({ saves: { ...state.saves, [saveKey]: pending }, lastSave: pending }))
        try {
          const data = await api<{ item: LibraryItemDetail; duplicate: boolean; idempotent: boolean; effects: string[] }>('/api/library/items', {
            method: 'POST',
            body: JSON.stringify({ ...request, clientRequestId: saveKey }),
          })
          const outcome: SaveOutcome = {
            key: saveKey,
            status: data.duplicate ? 'duplicate' : 'saved',
            message: data.duplicate
              ? `Already saved as “${data.item.title}”. Added to the chosen collections.`
              : `Saved “${data.item.title}”${data.item.collections.length ? ` to ${data.item.collections.map((collection) => collection.name).join(', ')}` : ''}.`,
            itemId: data.item.id,
            effects: data.effects,
            at: Date.now(),
          }
          set((state) => ({ saves: { ...state.saves, [saveKey]: outcome }, lastSave: outcome }))
          void get().loadSidebar()
          void get().refresh()
          return outcome
        } catch (error) {
          const outcome: SaveOutcome = { key: saveKey, status: 'failed', message: friendlyError(error), at: Date.now() }
          set((state) => ({ saves: { ...state.saves, [saveKey]: outcome }, lastSave: outcome }))
          return outcome
        }
      },

      retrySave: async (key) => {
        const request = saveRequests.get(key)
        return request ? get().save(request, key) : null
      },

      addVersionFromCapture: async (itemId, request) => {
        const key = createId()
        const pending: SaveOutcome = { key, status: 'pending', message: 'Adding a new version…', at: Date.now() }
        set({ lastSave: pending })
        try {
          const data = await api<{ item: LibraryItemDetail }>(`/api/library/items/${encodeURIComponent(itemId)}/versions`, {
            method: 'POST',
            body: JSON.stringify(request),
          })
          const outcome: SaveOutcome = { key, status: 'saved', message: `Added version ${data.item.body.version} to “${data.item.title}”. Earlier versions are unchanged.`, itemId, at: Date.now() }
          set((state) => ({ lastSave: outcome, activeItem: state.activeItemId === itemId ? data.item : state.activeItem }))
          return outcome
        } catch (error) {
          const outcome: SaveOutcome = { key, status: 'failed', message: friendlyError(error), at: Date.now() }
          set({ lastSave: outcome })
          return outcome
        }
      },

      setDefaultPreset: (defaultPreset) => set({ defaultPreset }),
      setCustomComponents: (customComponents) => set({ customComponents }),
      setDefaultCollectionIds: (defaultCollectionIds) => set({ defaultCollectionIds }),

      emptyTrash: async () => {
        try {
          await api('/api/library/trash/empty', { method: 'POST' })
          await Promise.all([get().refresh(), get().loadSidebar()])
        } catch (error) {
          set({ error: friendlyError(error) })
        }
      },

      /**
       * Uploads v1.1 saves that only ever lived in this browser. The server
       * converts them idempotently; the original browser copy is kept under a
       * separate key until the upload is confirmed, then retained as a backup.
       */
      migrateLegacyBrowserSaves: async () => {
        if (get().legacyMigration.status === 'running') return
        let raw: string | null = null
        try {
          raw = localStorage.getItem(LEGACY_COLLECTIONS_KEY)
        } catch {
          set({ legacyMigration: { status: 'none' } })
          return
        }
        if (!raw) {
          set({ legacyMigration: { status: 'none' } })
          return
        }
        let items: unknown[] = []
        try {
          const parsed = JSON.parse(raw) as { state?: { items?: unknown[] } }
          items = Array.isArray(parsed?.state?.items) ? parsed.state.items : []
        } catch {
          set({ legacyMigration: { status: 'failed', message: 'The browser copy of your v1.1 saves could not be read. It was left unchanged.' } })
          return
        }
        if (items.length === 0) {
          set({ legacyMigration: { status: 'none' } })
          return
        }
        set({ legacyMigration: { status: 'running', message: `Moving ${items.length} saved item${items.length === 1 ? '' : 's'} from this browser into Collections…` } })
        try {
          const result = await api<{ imported: number; duplicate: number; variant: number; invalid: number }>('/api/library/import-legacy', {
            method: 'POST',
            body: JSON.stringify({ items, origin: 'legacy-browser' }),
          })
          try {
            localStorage.setItem(LEGACY_MIGRATED_KEY, JSON.stringify({ migratedAt: new Date().toISOString(), result, original: raw }))
            localStorage.removeItem(LEGACY_COLLECTIONS_KEY)
          } catch {
            // The server copy is durable; a full browser store only means the
            // original stays in place and the idempotent upload repeats safely.
          }
          const parts = [
            `${result.imported} imported`,
            result.duplicate ? `${result.duplicate} already saved` : '',
            result.variant ? `${result.variant} kept as separate variants` : '',
            result.invalid ? `${result.invalid} unreadable` : '',
          ].filter(Boolean)
          set({ legacyMigration: { status: 'done', message: `Browser saves moved to Collections: ${parts.join(', ')}.` } })
          void get().refresh()
          void get().loadSidebar()
        } catch (error) {
          set({ legacyMigration: { status: 'failed', message: `${friendlyError(error)} Your browser copy is unchanged and will be retried.` } })
        }
      },

      dismissLastSave: () => set({ lastSave: null }),
    }),
    {
      name: KEEPINDEX_STORAGE_KEYS.libraryPreferences,
      storage: createJSONStorage(() => localStorage),
      // Only preferences persist in the browser. Saved items live in SQLite.
      partialize: (state) => ({
        defaultPreset: state.defaultPreset,
        customComponents: state.customComponents,
        defaultCollectionIds: state.defaultCollectionIds,
      }),
    }
  )
)
