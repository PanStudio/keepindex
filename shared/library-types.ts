/**
 * Collections data shapes shared by the server and the browser. Type-only:
 * nothing here imports server or DOM modules.
 */
import type { AnswerStatus, SaveCapture, SaveComponents, SaveKind, SavePreset, SavedRecallType } from './library-policy'

export type LibraryStatus = 'active' | 'archived' | 'trashed'
export type LibraryOrigin = 'capture' | 'legacy-server' | 'legacy-browser' | 'import' | 'manual'

export type LibrarySaveRequest = {
  clientRequestId?: string
  kind?: SaveKind
  preset: SavePreset
  components?: Partial<SaveComponents>
  capture: SaveCapture
  title?: string
  note?: string
  tags?: string[]
  collectionIds?: string[]
  newCollectionName?: string
  pinned?: boolean
  allowDuplicate?: boolean
}

export type LibraryItemSummary = {
  id: string
  kind: SaveKind
  title: string
  question: string
  mode: string | null
  status: LibraryStatus
  pinned: boolean
  answerStatus: AnswerStatus
  authority: 'generated' | 'user' | 'source' | 'mixed'
  origin: LibraryOrigin
  preset: string
  preview: string
  notePreview: string
  tags: string[]
  collections: Array<{ id: string; name: string }>
  evidenceCount: number
  excerptCount: number
  localPointerCount: number
  linkCount: number
  sourceTypes: Array<'web' | 'history' | 'local'>
  capturedAt: number
  createdAt: number
  updatedAt: number
  archivedAt: number | null
  trashedAt: number | null
  revision: number
  currentVersion: number
  sizeBytes: number
}

export type LibraryEvidenceView = {
  id: string
  kind: 'web' | 'history' | 'local'
  label: string | null
  role: 'cited' | 'retrieved' | 'selected'
  position: number
  retainExcerpt: boolean
  retainSnapshot: boolean
  url: string | null
  domain: string | null
  title: string
  filePath: string | null
  resourceLabel: string | null
  startLine: number | null
  endLine: number | null
  publishedDate: string | null
  sourceModifiedAt: number | null
  retrievedAt: number | null
  indexedAt: number | null
  engines: string[]
  excerpt: string | null
  excerptKind: 'snippet' | 'fetched' | 'indexed-passage' | 'none'
  contentHash: string | null
  hasSnapshot: boolean
  /** Other saved items that reference the same observation. */
  sharedWith: number
}

export type LibraryItemDetail = LibraryItemSummary & {
  note: string
  components: Partial<SaveComponents>
  scope: Record<string, unknown>
  runtime: Record<string, unknown>
  ledger: Record<string, unknown>
  omissions: Array<{ field: string; reason: string }>
  effects: string[]
  originRequestId: string | null
  body: { version: number; markdown: string; kind: string; citationStyle: string; partial: boolean; selection: unknown; reason: string; createdAt: number }
  versions: Array<{ version: number; reason: string; kind: string; citationStyle: string; createdAt: number; chars: number }>
  evidence: LibraryEvidenceView[]
  /** Label → evidence id for the current version's citation markers. */
  citationMap: Record<string, string>
  citations: Array<{ claimIndex: number; label: string; evidenceId: string }>
  links: Array<{ itemId: string; title: string; relation: string; origin: 'user' | 'suggested' | 'derived'; direction: 'outgoing' | 'incoming'; status: LibraryStatus }>
}

export type LibraryListQuery = {
  q?: string
  collectionId?: string
  tag?: string
  kind?: SaveKind
  sourceType?: 'web' | 'history' | 'local'
  status?: LibraryStatus | 'all'
  pinned?: boolean
  answerStatus?: AnswerStatus
  from?: number
  to?: number
  sort?: 'updated' | 'created' | 'title'
  limit?: number
  cursor?: string
}

export type LibraryCollection = {
  id: string
  name: string
  description: string
  color: string | null
  itemCount: number
  revision: number
  createdAt: number
  updatedAt: number
}

export type RecallCandidate = {
  type: SavedRecallType
  itemId: string
  itemTitle: string
  /** Every saved item that retains this same observation. Not independent support. */
  savedIn: string[]
  evidenceId: string | null
  title: string
  text: string
  url: string | null
  filePath: string | null
  startLine: number | null
  endLine: number | null
  publishedDate: string | null
  retrievedAt: number | null
  savedAt: number
  answerStatus: AnswerStatus
  score: number
  queryCoverage: number
  queryTermCount: number
  canonicalUrl: string | null
}

