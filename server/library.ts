/**
 * Collections v2: durable saved knowledge.
 *
 * SQLite is the authority. Items are stable identities with versioned bodies,
 * user annotations kept separate from captured content, many-to-many
 * collection memberships, tags, explicit links, and content-addressed
 * evidence that several items may share without duplication. The recall index
 * (library_fts) is derived: it only ever contains text an item's save policy
 * retains, and it is rebuilt from the tables on demand.
 */
import { createHash } from 'node:crypto'
import { asRows, inTransaction, parseJson, prepare, type Row, type SqliteDatabase, type SqlValue } from './database'
import { canonicalizeUrl, hostOf, tokenizeQuery } from './retrieval'
import {
  extractCitationLabels,
  mapCitations,
  planSave,
  rewriteCitations,
  splitClaims,
  type AnswerStatus,
  type SaveCapture,
  type SaveComponents,
  type SaveKind,
  type SavePlan,
  type SavePreset,
} from '../shared/library-policy'

export type {
  LibraryStatus,
  LibraryOrigin,
  LibrarySaveRequest,
  LibraryItemSummary,
  LibraryEvidenceView,
  LibraryItemDetail,
  LibraryListQuery,
  LibraryCollection,
  RecallCandidate,
} from '../shared/library-types'
import type {
  LibraryCollection,
  LibraryEvidenceView,
  LibraryItemDetail,
  LibraryItemSummary,
  LibraryListQuery,
  LibraryOrigin,
  LibrarySaveRequest,
  LibraryStatus,
  RecallCandidate,
} from '../shared/library-types'

export class LibraryConflictError extends Error {
  constructor(message: string, readonly current: LibraryItemDetail | LibraryCollection | null) {
    super(message)
    this.name = 'LibraryConflictError'
  }
}

export class LibraryNotFoundError extends Error {
  constructor(message = 'Saved item not found') {
    super(message)
    this.name = 'LibraryNotFoundError'
  }
}

export class LibraryValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LibraryValidationError'
  }
}

/** Validate the entire untrusted tree before any import writes take place. */
export function validateLibraryImport(payload: unknown): void {
  let nodes = 0
  let bytes = 0
  const recordArrays = new Set(['items', 'collections', 'evidence', 'sources', 'localSources', 'omissions', 'phases'])
  const recordFields = new Set(['body', 'ledger', 'runtime', 'scope', 'components'])
  const stringCaps: Record<string, number> = {
    id: 160, title: 500, name: 100, filePath: 4000, url: 3000, canonicalUrl: 3000,
    note: 20_000, question: 2000, query: 2000, resourceLabel: 100, description: 500,
  }
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  const visit = (value: unknown, depth: number, field: string): void => {
    if (++nodes > 100_000 || depth > 32) throw new LibraryValidationError('Import is too complex (maximum depth 32)')
    bytes += 8
    if (typeof value === 'string') {
      if (value.length > (Object.hasOwn(stringCaps, field) ? stringCaps[field] : 300_000)) {
        throw new LibraryValidationError('Import string exceeds its length limit')
      }
      bytes += Buffer.byteLength(value)
    } else if (Array.isArray(value)) {
      if (value.length > 5000) throw new LibraryValidationError('Import accepts at most 5,000 entries per list')
      for (const item of value) {
        if (recordArrays.has(field) && !isRecord(item)) throw new LibraryValidationError('Import entries must be objects')
        visit(item, depth + 1, '')
      }
    } else if (isRecord(value)) {
      for (const [key, entry] of Object.entries(value)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new LibraryValidationError('Unsafe import property')
        if (key.length > 200) throw new LibraryValidationError('Import property name is too long')
        bytes += Buffer.byteLength(key)
        if (recordArrays.has(key) && entry != null && !Array.isArray(entry)) throw new LibraryValidationError('Import lists must be arrays')
        if (recordFields.has(key) && entry != null && !isRecord(entry)) throw new LibraryValidationError('Import metadata must be an object')
        visit(entry, depth + 1, key)
      }
    }
    if (bytes > 3_000_000) throw new LibraryValidationError('Import exceeds the 3 MB safety limit')
  }
  visit(payload, 0, Array.isArray(payload) ? 'items' : '')
}

function sha1(value: string): string {
  return createHash('sha1').update(value).digest('hex')
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function plainPreview(markdown: string, max = 260): string {
  return rewriteCitations(markdown, () => false)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`|[\]()-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return []
  const seen = new Set<string>()
  const output: string[] = []
  for (const tag of tags) {
    if (typeof tag !== 'string') continue
    const normalized = tag.trim().replace(/^#/, '').replace(/\s+/g, '-').slice(0, 48)
    const key = normalized.toLowerCase()
    if (!normalized || seen.has(key)) continue
    seen.add(key)
    output.push(normalized)
    if (output.length >= 24) break
  }
  return output
}

function deriveTitle(capture: SaveCapture, kind: SaveKind, plan: SavePlan): string {
  const question = capture.question.replace(/\s+/g, ' ').trim()
  if (kind === 'passage' && plan.body.markdown) return plainPreview(plan.body.markdown, 90) || question.slice(0, 120)
  if ((kind === 'source' || kind === 'sources') && plan.evidence.length > 0) {
    return plan.evidence.length === 1 ? plan.evidence[0].title.slice(0, 160) : `${plan.evidence.length} sources · ${question.slice(0, 100)}`
  }
  return question.slice(0, 160) || 'Untitled saved item'
}

function evidenceIdentity(kind: 'web' | 'history' | 'local', input: { url?: string | null; filePath?: string | null; startLine?: number | null; endLine?: number | null }): string {
  if (kind === 'local') return `file:${input.filePath ?? ''}:${input.startLine ?? 0}:${input.endLine ?? 0}`
  return `url:${canonicalizeUrl(input.url ?? '')}`
}

/** Evidence rows are immutable observations: identity plus retained text. */
function evidenceId(kind: 'web' | 'history' | 'local', identity: string, excerpt: string | undefined, snapshot: string | undefined): string {
  return sha1(`${kind}\n${identity}\n${excerpt ?? ''}\n${snapshot ? sha1(snapshot) : ''}`).slice(0, 32)
}

type Cursor = { value: number | string; id: string } | { offset: number }

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function ftsQueryFor(input: string, operator: 'OR' | 'AND' = 'OR'): string | null {
  const tokens = Array.from(new Set(tokenizeQuery(input))).slice(0, 16)
  if (tokens.length === 0) {
    // Non-stopword filtering can empty short identifiers; fall back to raw terms.
    const raw = Array.from(new Set(input.toLowerCase().split(/[^a-z0-9_]+/).filter((token) => token.length >= 2))).slice(0, 8)
    if (raw.length === 0) return null
    return raw.map((token) => `"${token}"*`).join(` ${operator} `)
  }
  return tokens.map((token) => `"${token}"*`).join(` ${operator} `)
}

export type LibraryService = ReturnType<typeof createLibraryService>

export function createLibraryService(options: { getDb: () => Promise<SqliteDatabase>; now?: () => number }) {
  const now = options.now ?? Date.now
  let readyPromise: Promise<SqliteDatabase> | null = null

  async function db(): Promise<SqliteDatabase> {
    readyPromise ??= (async () => {
      const handle = await options.getDb()
      convertLegacyServerRows(handle)
      const indexed = Number((prepare(handle, 'SELECT COUNT(*) AS count FROM library_fts').get() as Row | undefined)?.count ?? 0)
      const items = Number((prepare(handle, "SELECT COUNT(*) AS count FROM library_items WHERE status <> 'trashed'").get() as Row | undefined)?.count ?? 0)
      if (indexed === 0 && items > 0) await rebuildIndexInBatches(handle)
      return handle
    })().catch((error) => {
      readyPromise = null
      throw error
    })
    return readyPromise
  }

  // ------------------------------------------------------------------------
  // Recall index
  // ------------------------------------------------------------------------

  function reindexItem(handle: SqliteDatabase, itemId: string): void {
    prepare(handle, 'DELETE FROM library_fts WHERE item_id = ?').run(itemId)
    const item = prepare(handle, 'SELECT * FROM library_items WHERE id = ?').get(itemId) as Row | undefined
    if (!item || item.status === 'trashed') return
    const insert = prepare(handle, 'INSERT INTO library_fts (item_id, facet, evidence_id, title, body) VALUES (?, ?, ?, ?, ?)')
    const tags = asRows(prepare(handle, 'SELECT tag FROM library_tags WHERE item_id = ?').all(itemId)).map((row) => String(row.tag)).join(' ')
    const title = String(item.title ?? '')
    insert.run(itemId, 'title', null, title, `${String(item.question ?? '')} ${tags}`)
    const version = prepare(handle, 'SELECT body_markdown FROM library_item_versions WHERE item_id = ? AND version = ?')
      .get(itemId, Number(item.current_version ?? 1)) as Row | undefined
    const body = String(version?.body_markdown ?? '')
    if (body.trim()) {
      // A failed draft stays findable in the library but never enters recall.
      insert.run(itemId, item.answer_status === 'failed_draft' ? 'failed-draft' : 'answer', null, title, rewriteCitations(body, () => false))
    }
    const note = String(item.note ?? '')
    if (note.trim()) insert.run(itemId, 'note', null, title, note)
    for (const row of asRows(prepare(
      handle,
      `SELECT e.id, e.title, e.url, e.file_path, e.excerpt, ie.retain_excerpt
       FROM library_item_evidence ie JOIN library_evidence e ON e.id = ie.evidence_id
       WHERE ie.item_id = ?`
    ).all(itemId))) {
      if (Number(row.retain_excerpt) === 1 && typeof row.excerpt === 'string' && row.excerpt.trim()) {
        insert.run(itemId, 'excerpt', String(row.id), String(row.title ?? ''), row.excerpt)
      } else {
        insert.run(itemId, 'link', String(row.id), String(row.title ?? ''), String(row.url ?? row.file_path ?? ''))
      }
    }
  }

  /**
   * Rebuilds the derived recall index in bounded transactions, yielding the
   * event loop between batches so a large library cannot stall the API.
   */
  async function rebuildIndexInBatches(handle: SqliteDatabase): Promise<number> {
    const ids = asRows(prepare(handle, "SELECT id FROM library_items WHERE status <> 'trashed'").all()).map((row) => String(row.id))
    handle.exec('DELETE FROM library_fts;')
    for (let offset = 0; offset < ids.length; offset += 200) {
      inTransaction(handle, () => {
        for (const id of ids.slice(offset, offset + 200)) reindexItem(handle, id)
      })
      await new Promise<void>((resolveYield) => setTimeout(resolveYield, 0))
    }
    return ids.length
  }

  // ------------------------------------------------------------------------
  // Evidence garbage collection
  // ------------------------------------------------------------------------

  /** Deletes observations no remaining item references. Shared ones survive. */
  function collectEvidence(handle: SqliteDatabase, candidateIds: readonly string[]): { deleted: number; retained: number } {
    let deleted = 0
    let retained = 0
    for (const id of new Set(candidateIds)) {
      const referenced = prepare(handle, 'SELECT 1 AS present FROM library_item_evidence WHERE evidence_id = ? LIMIT 1').get(id)
      if (referenced) {
        retained += 1
        continue
      }
      prepare(handle, 'DELETE FROM library_evidence WHERE id = ?').run(id)
      deleted += 1
    }
    return { deleted, retained }
  }

  // ------------------------------------------------------------------------
  // Write paths
  // ------------------------------------------------------------------------

  function insertPlannedItem(handle: SqliteDatabase, input: {
    id: string
    kind: SaveKind
    plan: SavePlan
    capture: SaveCapture
    preset: SavePreset | string
    components: Partial<SaveComponents>
    title: string
    note: string
    tags: string[]
    pinned: boolean
    origin: LibraryOrigin
    clientRequestId: string | null
    capturedAt: number
    createdAt: number
    status?: LibraryStatus
    ledgerExtra?: Record<string, unknown>
  }): void {
    const { plan, capture } = input
    const timestamp = now()
    const fingerprint = sha1([
      input.kind,
      capture.question.trim().toLowerCase(),
      plan.body.markdown.trim(),
      plan.evidence.map((item) => `${item.key}:${item.retainExcerpt ? sha1(item.excerpt ?? '') : '-'}`).sort().join('|'),
    ].join('\n'))
    const ledger = {
      ...(plan.trail ? { trail: plan.trail } : {}),
      ...(plan.savedReferences.length > 0 ? { savedReferences: plan.savedReferences } : {}),
      ...(capture.quality ? { quality: capture.quality } : {}),
      ...(input.ledgerExtra ?? {}),
    }
    prepare(
      handle,
      `INSERT INTO library_items
        (id, kind, title, question, mode, status, pinned, answer_status, authority, note,
         current_version, revision, preset, components_json, scope_json, runtime_json, ledger_json,
         omissions_json, origin, origin_request_id, client_request_id, content_fingerprint,
         size_bytes, captured_at, created_at, updated_at, archived_at, trashed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`
    ).run(
      input.id,
      input.kind,
      input.title,
      capture.question.slice(0, 2000),
      capture.mode,
      input.status ?? 'active',
      input.pinned ? 1 : 0,
      plan.answerStatus,
      plan.authority,
      input.note.slice(0, 20_000),
      String(input.preset),
      JSON.stringify(input.components),
      JSON.stringify(capture.scope ?? {}),
      JSON.stringify(plan.runtime ?? {}),
      JSON.stringify(ledger),
      JSON.stringify({ omissions: plan.omissions, effects: plan.effects }),
      input.origin,
      capture.requestId ?? null,
      input.clientRequestId,
      fingerprint,
      plan.approxBytes,
      input.capturedAt,
      input.createdAt,
      timestamp
    )
    prepare(
      handle,
      `INSERT INTO library_item_versions
        (item_id, version, body_markdown, body_kind, citation_style, partial, selection_json, reason, created_at)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.id,
      plan.body.markdown,
      plan.body.kind,
      plan.body.citationStyle,
      plan.body.partial ? 1 : 0,
      capture.selection ? JSON.stringify({ text: capture.selection.text.slice(0, 4000), partial: capture.selection.partial, blockCount: capture.selection.blockCount }) : null,
      input.origin === 'capture' || input.origin === 'manual' ? 'capture' : input.origin === 'import' ? 'import' : 'legacy',
      input.createdAt
    )
    const labelToEvidence = writePlannedEvidence(handle, input.id, plan)
    writeCitations(handle, input.id, 1, plan, labelToEvidence)
    for (const reference of plan.savedReferences) {
      if (reference.itemId === input.id) continue
      const exists = prepare(handle, 'SELECT 1 AS present FROM library_items WHERE id = ?').get(reference.itemId)
      if (!exists) continue
      prepare(
        handle,
        `INSERT OR IGNORE INTO library_links (from_item, to_item, relation, origin, created_at)
         VALUES (?, ?, 'cites', 'derived', ?)`
      ).run(input.id, reference.itemId, timestamp)
    }
    for (const tag of input.tags) prepare(handle, 'INSERT OR IGNORE INTO library_tags (item_id, tag) VALUES (?, ?)').run(input.id, tag)
  }

  function writePlannedEvidence(handle: SqliteDatabase, itemId: string, plan: SavePlan): Map<string, string> {
    const labelToEvidence = new Map<string, string>()
    const timestamp = now()
    plan.evidence.forEach((item, position) => {
      const identity = evidenceIdentity(item.sourceKind, item)
      const id = evidenceId(item.sourceKind, identity, item.retainExcerpt ? item.excerpt : undefined, item.retainSnapshot ? item.snapshot : undefined)
      prepare(
        handle,
        `INSERT OR IGNORE INTO library_evidence
          (id, kind, identity, url, canonical_url, domain, file_path, resource_label, start_line, end_line,
           title, published_date, source_modified_at, retrieved_at, indexed_at, provider, engines_json,
           excerpt, excerpt_kind, content_hash, snapshot, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        item.sourceKind,
        identity,
        item.url ?? null,
        item.url ? canonicalizeUrl(item.url) : null,
        item.url ? hostOf(item.url) || null : null,
        item.filePath ?? null,
        item.resourceLabel ?? null,
        item.startLine ?? null,
        item.endLine ?? null,
        item.title.slice(0, 500),
        item.publishedDate ?? null,
        item.sourceModifiedAt ?? null,
        item.retrievedAt ?? null,
        item.indexedAt ?? null,
        item.sourceKind === 'history' ? 'browser-history' : item.sourceKind === 'local' ? 'local-index' : (item.engines?.length ? 'searxng' : null),
        item.engines?.length ? JSON.stringify(item.engines.slice(0, 12)) : null,
        item.retainExcerpt ? item.excerpt ?? null : null,
        item.retainExcerpt ? item.excerptKind : 'none',
        item.retainExcerpt && item.excerpt ? sha1(item.excerpt) : null,
        item.retainSnapshot ? item.snapshot ?? null : null,
        timestamp
      )
      prepare(
        handle,
        `INSERT OR IGNORE INTO library_item_evidence
          (item_id, evidence_id, label, role, position, retain_excerpt, retain_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(itemId, id, item.label, item.role, position, item.retainExcerpt ? 1 : 0, item.retainSnapshot ? 1 : 0)
      labelToEvidence.set(item.label, id)
    })
    return labelToEvidence
  }

  function writeCitations(handle: SqliteDatabase, itemId: string, version: number, plan: SavePlan, labelToEvidence: Map<string, string>): void {
    const insert = prepare(
      handle,
      `INSERT OR IGNORE INTO library_citations (item_id, version, claim_index, evidence_id, label) VALUES (?, ?, ?, ?, ?)`
    )
    for (const claim of plan.citations) {
      for (const label of claim.labels) {
        const evidence = labelToEvidence.get(label)
        if (evidence) insert.run(itemId, version, claim.claimIndex, evidence, label)
      }
    }
  }

  function ensureCollectionsExist(handle: SqliteDatabase, ids: readonly string[]): string[] {
    return ids.filter((id) => prepare(handle, 'SELECT 1 AS present FROM library_collections WHERE id = ?').get(id))
  }

  function createCollectionSync(handle: SqliteDatabase, name: string, description = '', color: string | null = null): LibraryCollection {
    const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, 80)
    if (!trimmed) throw new LibraryValidationError('Collection name required')
    const existing = prepare(handle, 'SELECT * FROM library_collections WHERE name = ? COLLATE NOCASE').get(trimmed) as Row | undefined
    if (existing) return mapCollection(handle, existing)
    const timestamp = now()
    const id = crypto.randomUUID()
    prepare(
      handle,
      'INSERT INTO library_collections (id, name, description, color, revision, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)'
    ).run(id, trimmed, description.slice(0, 500), color, timestamp, timestamp)
    return mapCollection(handle, prepare(handle, 'SELECT * FROM library_collections WHERE id = ?').get(id) as Row)
  }

  function mapCollection(handle: SqliteDatabase, row: Row): LibraryCollection {
    const count = prepare(
      handle,
      `SELECT COUNT(*) AS count FROM library_memberships m JOIN library_items i ON i.id = m.item_id
       WHERE m.collection_id = ? AND i.status <> 'trashed'`
    ).get(String(row.id)) as Row | undefined
    return {
      id: String(row.id),
      name: String(row.name ?? ''),
      description: String(row.description ?? ''),
      color: row.color == null ? null : String(row.color),
      itemCount: Number(count?.count ?? 0),
      revision: Number(row.revision ?? 1),
      createdAt: Number(row.created_at ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
    }
  }

  function addMemberships(handle: SqliteDatabase, itemId: string, collectionIds: readonly string[]): void {
    const timestamp = now()
    for (const collectionId of ensureCollectionsExist(handle, collectionIds)) {
      prepare(handle, 'INSERT OR IGNORE INTO library_memberships (collection_id, item_id, added_at) VALUES (?, ?, ?)')
        .run(collectionId, itemId, timestamp)
    }
  }

  function touchItem(handle: SqliteDatabase, itemId: string): void {
    prepare(handle, 'UPDATE library_items SET revision = revision + 1, updated_at = ? WHERE id = ?').run(now(), itemId)
  }

  // ------------------------------------------------------------------------
  // Read paths
  // ------------------------------------------------------------------------

  function summariesFor(handle: SqliteDatabase, rows: Row[]): LibraryItemSummary[] {
    if (rows.length === 0) return []
    const ids = rows.map((row) => String(row.id))
    const placeholders = ids.map(() => '?').join(', ')
    const tags = new Map<string, string[]>()
    for (const row of asRows(prepare(handle, `SELECT item_id, tag FROM library_tags WHERE item_id IN (${placeholders}) ORDER BY tag`).all(...ids))) {
      const list = tags.get(String(row.item_id)) ?? []
      list.push(String(row.tag))
      tags.set(String(row.item_id), list)
    }
    const collections = new Map<string, Array<{ id: string; name: string }>>()
    for (const row of asRows(prepare(
      handle,
      `SELECT m.item_id, c.id, c.name FROM library_memberships m JOIN library_collections c ON c.id = m.collection_id
       WHERE m.item_id IN (${placeholders}) ORDER BY c.name`
    ).all(...ids))) {
      const list = collections.get(String(row.item_id)) ?? []
      list.push({ id: String(row.id), name: String(row.name) })
      collections.set(String(row.item_id), list)
    }
    const evidence = new Map<string, { total: number; excerpts: number; local: number; links: number; kinds: Set<'web' | 'history' | 'local'> }>()
    for (const row of asRows(prepare(
      handle,
      `SELECT ie.item_id, e.kind, ie.retain_excerpt FROM library_item_evidence ie
       JOIN library_evidence e ON e.id = ie.evidence_id WHERE ie.item_id IN (${placeholders})`
    ).all(...ids))) {
      const entry = evidence.get(String(row.item_id)) ?? { total: 0, excerpts: 0, local: 0, links: 0, kinds: new Set() }
      const kind = String(row.kind) as 'web' | 'history' | 'local'
      entry.total += 1
      if (Number(row.retain_excerpt) === 1) entry.excerpts += 1
      if (kind === 'local') entry.local += 1
      else entry.links += 1
      entry.kinds.add(kind)
      evidence.set(String(row.item_id), entry)
    }
    const bodies = new Map<string, string>()
    for (const row of asRows(prepare(
      handle,
      `SELECT v.item_id, substr(v.body_markdown, 1, 900) AS body FROM library_item_versions v
       JOIN library_items i ON i.id = v.item_id AND v.version = i.current_version
       WHERE v.item_id IN (${placeholders})`
    ).all(...ids))) bodies.set(String(row.item_id), String(row.body ?? ''))

    return rows.map((row) => {
      const id = String(row.id)
      const counts = evidence.get(id)
      return {
        id,
        kind: String(row.kind) as SaveKind,
        title: String(row.title ?? ''),
        question: String(row.question ?? ''),
        mode: row.mode == null ? null : String(row.mode),
        status: String(row.status) as LibraryStatus,
        pinned: Number(row.pinned) === 1,
        answerStatus: String(row.answer_status) as AnswerStatus,
        authority: String(row.authority) as LibraryItemSummary['authority'],
        origin: String(row.origin) as LibraryOrigin,
        preset: String(row.preset ?? 'complete'),
        preview: plainPreview(bodies.get(id) ?? ''),
        notePreview: String(row.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
        tags: tags.get(id) ?? [],
        collections: collections.get(id) ?? [],
        evidenceCount: counts?.total ?? 0,
        excerptCount: counts?.excerpts ?? 0,
        localPointerCount: counts?.local ?? 0,
        linkCount: counts?.links ?? 0,
        sourceTypes: Array.from(counts?.kinds ?? []).sort(),
        capturedAt: Number(row.captured_at ?? 0),
        createdAt: Number(row.created_at ?? 0),
        updatedAt: Number(row.updated_at ?? 0),
        archivedAt: row.archived_at == null ? null : Number(row.archived_at),
        trashedAt: row.trashed_at == null ? null : Number(row.trashed_at),
        revision: Number(row.revision ?? 1),
        currentVersion: Number(row.current_version ?? 1),
        sizeBytes: Number(row.size_bytes ?? 0),
      }
    })
  }

  function detailSync(handle: SqliteDatabase, id: string): LibraryItemDetail | null {
    const row = prepare(handle, 'SELECT * FROM library_items WHERE id = ?').get(id) as Row | undefined
    if (!row) return null
    const [summary] = summariesFor(handle, [row])
    const currentVersion = Number(row.current_version ?? 1)
    const versionRows = asRows(prepare(
      handle,
      'SELECT version, body_markdown, body_kind, citation_style, partial, selection_json, reason, created_at FROM library_item_versions WHERE item_id = ? ORDER BY version DESC'
    ).all(id))
    const current = versionRows.find((version) => Number(version.version) === currentVersion) ?? versionRows[0]
    const evidence = asRows(prepare(
      handle,
      `SELECT e.*, ie.label, ie.role, ie.position, ie.retain_excerpt, ie.retain_snapshot,
              (SELECT COUNT(*) FROM library_item_evidence other WHERE other.evidence_id = e.id AND other.item_id <> ie.item_id) AS shared_with
       FROM library_item_evidence ie JOIN library_evidence e ON e.id = ie.evidence_id
       WHERE ie.item_id = ? ORDER BY ie.position`
    ).all(id)).map((evidenceRow): LibraryEvidenceView => ({
      id: String(evidenceRow.id),
      kind: String(evidenceRow.kind) as LibraryEvidenceView['kind'],
      label: evidenceRow.label == null ? null : String(evidenceRow.label),
      role: String(evidenceRow.role) as LibraryEvidenceView['role'],
      position: Number(evidenceRow.position ?? 0),
      retainExcerpt: Number(evidenceRow.retain_excerpt) === 1,
      retainSnapshot: Number(evidenceRow.retain_snapshot) === 1,
      url: evidenceRow.url == null ? null : String(evidenceRow.url),
      domain: evidenceRow.domain == null ? null : String(evidenceRow.domain),
      title: String(evidenceRow.title ?? ''),
      filePath: evidenceRow.file_path == null ? null : String(evidenceRow.file_path),
      resourceLabel: evidenceRow.resource_label == null ? null : String(evidenceRow.resource_label),
      startLine: evidenceRow.start_line == null ? null : Number(evidenceRow.start_line),
      endLine: evidenceRow.end_line == null ? null : Number(evidenceRow.end_line),
      publishedDate: evidenceRow.published_date == null ? null : String(evidenceRow.published_date),
      sourceModifiedAt: evidenceRow.source_modified_at == null ? null : Number(evidenceRow.source_modified_at),
      retrievedAt: evidenceRow.retrieved_at == null ? null : Number(evidenceRow.retrieved_at),
      indexedAt: evidenceRow.indexed_at == null ? null : Number(evidenceRow.indexed_at),
      engines: parseJson<string[]>(evidenceRow.engines_json, []),
      // An item that did not retain the text never exposes it, even when the
      // same observation row is shared with an item that did.
      excerpt: Number(evidenceRow.retain_excerpt) === 1 && evidenceRow.excerpt != null ? String(evidenceRow.excerpt) : null,
      excerptKind: Number(evidenceRow.retain_excerpt) === 1 ? String(evidenceRow.excerpt_kind) as LibraryEvidenceView['excerptKind'] : 'none',
      contentHash: evidenceRow.content_hash == null ? null : String(evidenceRow.content_hash),
      hasSnapshot: Number(evidenceRow.retain_snapshot) === 1 && evidenceRow.snapshot != null,
      sharedWith: Number(evidenceRow.shared_with ?? 0),
    }))
    const citations = asRows(prepare(
      handle,
      'SELECT claim_index, label, evidence_id FROM library_citations WHERE item_id = ? AND version = ? ORDER BY claim_index'
    ).all(id, currentVersion)).map((citation) => ({
      claimIndex: Number(citation.claim_index),
      label: String(citation.label),
      evidenceId: String(citation.evidence_id),
    }))
    const citationMap: Record<string, string> = {}
    for (const citation of citations) citationMap[citation.label] = citation.evidenceId
    if (currentVersion === 1) {
      for (const item of evidence) if (item.label && !citationMap[item.label]) citationMap[item.label] = item.id
    }
    const links = [
      ...asRows(prepare(
        handle,
        `SELECT l.to_item AS item_id, l.relation, l.origin, i.title, i.status FROM library_links l
         JOIN library_items i ON i.id = l.to_item WHERE l.from_item = ?`
      ).all(id)).map((link) => ({ link, direction: 'outgoing' as const })),
      ...asRows(prepare(
        handle,
        `SELECT l.from_item AS item_id, l.relation, l.origin, i.title, i.status FROM library_links l
         JOIN library_items i ON i.id = l.from_item WHERE l.to_item = ?`
      ).all(id)).map((link) => ({ link, direction: 'incoming' as const })),
    ].map(({ link, direction }) => ({
      itemId: String(link.item_id),
      title: String(link.title ?? ''),
      relation: String(link.relation ?? 'related'),
      origin: String(link.origin) as 'user' | 'suggested' | 'derived',
      direction,
      status: String(link.status) as LibraryStatus,
    }))
    const omissionPayload = parseJson<{ omissions?: Array<{ field: string; reason: string }>; effects?: string[] }>(row.omissions_json, {})
    return {
      ...summary,
      note: String(row.note ?? ''),
      components: parseJson<Partial<SaveComponents>>(row.components_json, {}),
      scope: parseJson<Record<string, unknown>>(row.scope_json, {}),
      runtime: parseJson<Record<string, unknown>>(row.runtime_json, {}),
      ledger: parseJson<Record<string, unknown>>(row.ledger_json, {}),
      omissions: Array.isArray(omissionPayload.omissions) ? omissionPayload.omissions : [],
      effects: Array.isArray(omissionPayload.effects) ? omissionPayload.effects : [],
      originRequestId: row.origin_request_id == null ? null : String(row.origin_request_id),
      body: {
        version: Number(current?.version ?? 1),
        markdown: String(current?.body_markdown ?? ''),
        kind: String(current?.body_kind ?? 'none'),
        citationStyle: String(current?.citation_style ?? 'none'),
        partial: Number(current?.partial ?? 0) === 1,
        selection: parseJson<unknown>(current?.selection_json, null),
        reason: String(current?.reason ?? 'capture'),
        createdAt: Number(current?.created_at ?? 0),
      },
      versions: versionRows.map((version) => ({
        version: Number(version.version),
        reason: String(version.reason),
        kind: String(version.body_kind),
        citationStyle: String(version.citation_style),
        createdAt: Number(version.created_at),
        chars: String(version.body_markdown ?? '').length,
      })),
      evidence,
      citationMap,
      citations,
      links,
    }
  }

  function buildListSql(query: LibraryListQuery): { where: string[]; values: SqlValue[] } {
    const where: string[] = []
    const values: SqlValue[] = []
    const status = query.status ?? 'active'
    if (status !== 'all') {
      where.push('i.status = ?')
      values.push(status)
    }
    if (query.collectionId) {
      where.push('EXISTS (SELECT 1 FROM library_memberships m WHERE m.item_id = i.id AND m.collection_id = ?)')
      values.push(query.collectionId)
    }
    if (query.tag) {
      where.push('EXISTS (SELECT 1 FROM library_tags t WHERE t.item_id = i.id AND t.tag = ? COLLATE NOCASE)')
      values.push(query.tag)
    }
    if (query.kind) {
      where.push('i.kind = ?')
      values.push(query.kind)
    }
    if (query.sourceType) {
      where.push(`EXISTS (SELECT 1 FROM library_item_evidence ie JOIN library_evidence e ON e.id = ie.evidence_id
        WHERE ie.item_id = i.id AND e.kind = ?)`)
      values.push(query.sourceType)
    }
    if (query.pinned != null) {
      where.push('i.pinned = ?')
      values.push(query.pinned ? 1 : 0)
    }
    if (query.answerStatus) {
      where.push('i.answer_status = ?')
      values.push(query.answerStatus)
    }
    if (query.from != null && Number.isFinite(query.from)) {
      where.push('i.captured_at >= ?')
      values.push(Math.trunc(query.from))
    }
    if (query.to != null && Number.isFinite(query.to)) {
      where.push('i.captured_at < ?')
      values.push(Math.trunc(query.to))
    }
    return { where, values }
  }

  async function listItems(query: LibraryListQuery = {}): Promise<{ items: LibraryItemSummary[]; total: number; nextCursor: string | null }> {
    const handle = await db()
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 40)))
    const { where, values } = buildListSql(query)
    const q = query.q?.trim()
    if (q) {
      const match = ftsQueryFor(q)
      if (!match) return { items: [], total: 0, nextCursor: null }
      const cursor = decodeCursor(query.cursor)
      const offset = cursor && 'offset' in cursor ? Math.max(0, Math.trunc(cursor.offset)) : 0
      // Text search spans every facet the item retains, including failed
      // drafts and link metadata, so the library can find anything saved.
      const ranked = asRows(prepare(
        handle,
        // A materialized CTE keeps bm25 out of the aggregate's context; SQLite
        // would otherwise flatten the subquery into the GROUP BY.
        `WITH r AS MATERIALIZED (
           SELECT item_id, bm25(library_fts, 0, 0, 0, 3.0, 1.0) AS rank FROM library_fts WHERE library_fts MATCH ?
         )
         SELECT i.*, MIN(r.rank) AS rank
         FROM r JOIN library_items i ON i.id = r.item_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         GROUP BY i.id ORDER BY i.pinned DESC, rank ASC, i.updated_at DESC
         LIMIT ? OFFSET ?`
      ).all(match, ...values, limit + 1, offset))
      const total = Number((prepare(
        handle,
        `SELECT COUNT(DISTINCT i.id) AS count FROM library_fts f JOIN library_items i ON i.id = f.item_id
         WHERE library_fts MATCH ? ${where.length ? `AND ${where.join(' AND ')}` : ''}`
      ).get(match, ...values) as Row | undefined)?.count ?? 0)
      const page = ranked.slice(0, limit)
      return {
        items: summariesFor(handle, page),
        total,
        nextCursor: ranked.length > limit ? encodeCursor({ offset: offset + limit }) : null,
      }
    }

    const sort = query.sort ?? 'updated'
    const column = sort === 'created' ? 'i.created_at' : sort === 'title' ? 'i.title' : 'i.updated_at'
    const direction = sort === 'title' ? 'ASC' : 'DESC'
    const cursor = decodeCursor(query.cursor)
    const pageWhere = [...where]
    const pageValues = [...values]
    if (cursor && 'value' in cursor) {
      pageWhere.push(direction === 'DESC'
        ? `(${column} < ? OR (${column} = ? AND i.id < ?))`
        : `(${column} > ? OR (${column} = ? AND i.id > ?))`)
      pageValues.push(cursor.value, cursor.value, cursor.id)
    }
    const rows = asRows(prepare(
      handle,
      `SELECT i.* FROM library_items i ${pageWhere.length ? `WHERE ${pageWhere.join(' AND ')}` : ''}
       ORDER BY ${column} ${direction}, i.id ${direction} LIMIT ?`
    ).all(...pageValues, limit + 1))
    const total = Number((prepare(
      handle,
      `SELECT COUNT(*) AS count FROM library_items i ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`
    ).get(...values) as Row | undefined)?.count ?? 0)
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: summariesFor(handle, page),
      total,
      nextCursor: rows.length > limit && last
        ? encodeCursor({ value: sort === 'title' ? String(last.title) : Number(sort === 'created' ? last.created_at : last.updated_at), id: String(last.id) })
        : null,
    }
  }

  async function getItem(id: string): Promise<LibraryItemDetail | null> {
    return detailSync(await db(), id)
  }

  // ------------------------------------------------------------------------
  // Save
  // ------------------------------------------------------------------------

  async function saveItem(
    request: LibrarySaveRequest,
    serverFacts: { answerStatus?: AnswerStatus; ledgerExtra?: Record<string, unknown> } = {}
  ): Promise<{ item: LibraryItemDetail; idempotent: boolean; duplicate: boolean; plan: SavePlan }> {
    const handle = await db()
    const capture = request.capture
    const kind = request.kind ?? (capture.mode === 'research' ? 'research' : capture.mode === 'search' ? 'search' : 'answer')
    const plan = planSave(capture, request.preset, request.components, kind)
    if (serverFacts.answerStatus && plan.answerStatus !== 'none') plan.answerStatus = serverFacts.answerStatus
    if (plan.answerStatus === 'failed_draft' && !plan.effects.some((effect) => effect.includes('failed draft'))) {
      plan.effects.push('Kept as a failed draft: never used as factual evidence.')
    }
    if (plan.body.markdown === '' && plan.evidence.length === 0 && !plan.trail && !(request.note ?? '').trim()) {
      throw new LibraryValidationError('Nothing to save with these choices. Keep at least the answer, a source, or the research trail.')
    }
    const clientRequestId = request.clientRequestId?.trim().slice(0, 120) || null
    if (clientRequestId) {
      const existing = prepare(handle, 'SELECT id FROM library_items WHERE client_request_id = ?').get(clientRequestId) as Row | undefined
      if (existing) return { item: detailSync(handle, String(existing.id))!, idempotent: true, duplicate: false, plan }
    }
    const tags = normalizeTags(request.tags)
    const result = inTransaction(handle, () => {
      const collectionIds = [...(request.collectionIds ?? [])]
      if (request.newCollectionName?.trim()) collectionIds.push(createCollectionSync(handle, request.newCollectionName).id)
      if (!request.allowDuplicate) {
        const fingerprint = sha1([
          kind,
          capture.question.trim().toLowerCase(),
          plan.body.markdown.trim(),
          plan.evidence.map((item) => `${item.key}:${item.retainExcerpt ? sha1(item.excerpt ?? '') : '-'}`).sort().join('|'),
        ].join('\n'))
        const duplicate = prepare(
          handle,
          "SELECT id FROM library_items WHERE content_fingerprint = ? AND status <> 'trashed' LIMIT 1"
        ).get(fingerprint) as Row | undefined
        if (duplicate) {
          // Saving identical content again adds it to the requested places
          // instead of creating a second copy.
          const duplicateId = String(duplicate.id)
          addMemberships(handle, duplicateId, collectionIds)
          for (const tag of tags) prepare(handle, 'INSERT OR IGNORE INTO library_tags (item_id, tag) VALUES (?, ?)').run(duplicateId, tag)
          touchItem(handle, duplicateId)
          reindexItem(handle, duplicateId)
          return { id: duplicateId, duplicate: true }
        }
      }
      const id = crypto.randomUUID()
      const timestamp = now()
      insertPlannedItem(handle, {
        id,
        kind,
        plan,
        capture,
        preset: request.preset,
        components: request.components ?? {},
        title: text(request.title, 300).trim() || deriveTitle(capture, kind, plan),
        note: text(request.note, 20_000),
        tags,
        pinned: request.pinned === true,
        origin: 'capture',
        clientRequestId,
        capturedAt: Number.isFinite(capture.capturedAt) ? capture.capturedAt : timestamp,
        createdAt: timestamp,
        ledgerExtra: serverFacts.ledgerExtra,
      })
      addMemberships(handle, id, collectionIds)
      reindexItem(handle, id)
      return { id, duplicate: false }
    })
    return { item: detailSync(handle, result.id)!, idempotent: false, duplicate: result.duplicate, plan }
  }

  /** A user-written note with no captured content. */
  async function createNote(input: { title: string; note: string; tags?: string[]; collectionIds?: string[]; clientRequestId?: string }): Promise<LibraryItemDetail> {
    const saved = await saveItem({
      clientRequestId: input.clientRequestId,
      kind: 'note',
      preset: 'custom',
      components: { answer: 'none', citations: false, excerpts: 'none', links: false, localPointers: false, trail: false, runtime: false, snapshots: false },
      capture: { question: input.title, mode: 'ai', sources: { web: [], local: [] }, capturedAt: now() },
      title: input.title,
      note: input.note,
      tags: input.tags,
      collectionIds: input.collectionIds,
      allowDuplicate: true,
    })
    return saved.item
  }

  // ------------------------------------------------------------------------
  // Update
  // ------------------------------------------------------------------------

  async function updateItem(id: string, patch: {
    expectedRevision?: number
    title?: string
    note?: string
    pinned?: boolean
    tags?: string[]
    status?: LibraryStatus
  }): Promise<LibraryItemDetail> {
    const handle = await db()
    inTransaction(handle, () => {
      const row = prepare(handle, 'SELECT revision, status FROM library_items WHERE id = ?').get(id) as Row | undefined
      if (!row) throw new LibraryNotFoundError()
      if (patch.expectedRevision != null && Number(row.revision) !== patch.expectedRevision) {
        throw new LibraryConflictError('This item changed in another tab. Review the latest version and try again.', null)
      }
      const timestamp = now()
      if (patch.title != null) {
        const title = patch.title.replace(/\s+/g, ' ').trim().slice(0, 300)
        if (!title) throw new LibraryValidationError('Title cannot be empty')
        prepare(handle, 'UPDATE library_items SET title = ? WHERE id = ?').run(title, id)
      }
      if (patch.note != null) prepare(handle, 'UPDATE library_items SET note = ? WHERE id = ?').run(patch.note.slice(0, 20_000), id)
      if (patch.pinned != null) prepare(handle, 'UPDATE library_items SET pinned = ? WHERE id = ?').run(patch.pinned ? 1 : 0, id)
      if (patch.tags) {
        prepare(handle, 'DELETE FROM library_tags WHERE item_id = ?').run(id)
        for (const tag of normalizeTags(patch.tags)) prepare(handle, 'INSERT OR IGNORE INTO library_tags (item_id, tag) VALUES (?, ?)').run(id, tag)
      }
      if (patch.status && patch.status !== row.status) {
        prepare(
          handle,
          `UPDATE library_items SET status = ?,
             archived_at = CASE WHEN ? = 'archived' THEN ? ELSE NULL END,
             trashed_at = CASE WHEN ? = 'trashed' THEN ? ELSE NULL END
           WHERE id = ?`
        ).run(patch.status, patch.status, timestamp, patch.status, timestamp, id)
      }
      prepare(handle, 'UPDATE library_items SET revision = revision + 1, updated_at = ? WHERE id = ?').run(timestamp, id)
      reindexItem(handle, id)
    })
    return detailSync(handle, id)!
  }

  /**
   * Adds a new version. A user edit keeps the previous version's label map so
   * its citations still resolve; a new capture brings its own evidence. Older
   * versions and their citation edges are never rewritten.
   */
  async function addVersion(id: string, input: {
    expectedRevision?: number
    markdown?: string
    capture?: SaveCapture
    preset?: SavePreset
    components?: Partial<SaveComponents>
  }): Promise<LibraryItemDetail> {
    const handle = await db()
    inTransaction(handle, () => {
      const row = prepare(handle, 'SELECT revision, current_version, kind FROM library_items WHERE id = ?').get(id) as Row | undefined
      if (!row) throw new LibraryNotFoundError()
      if (input.expectedRevision != null && Number(row.revision) !== input.expectedRevision) {
        throw new LibraryConflictError('This item changed in another tab. Review the latest version and try again.', null)
      }
      const previousVersion = Number(row.current_version ?? 1)
      const version = Number((prepare(handle, 'SELECT MAX(version) AS version FROM library_item_versions WHERE item_id = ?').get(id) as Row | undefined)?.version ?? previousVersion) + 1
      const timestamp = now()
      if (input.capture) {
        const plan = planSave(input.capture, input.preset ?? 'complete', input.components, String(row.kind) as SaveKind)
        prepare(
          handle,
          `INSERT INTO library_item_versions (item_id, version, body_markdown, body_kind, citation_style, partial, selection_json, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 'refresh', ?)`
        ).run(id, version, plan.body.markdown, plan.body.kind, plan.body.citationStyle, plan.body.partial ? 1 : 0, timestamp)
        const labels = writePlannedEvidence(handle, id, plan)
        writeCitations(handle, id, version, plan, labels)
        prepare(handle, 'UPDATE library_items SET answer_status = ?, captured_at = ? WHERE id = ?').run(plan.answerStatus, input.capture.capturedAt ?? timestamp, id)
      } else {
        const markdown = (input.markdown ?? '').slice(0, 300_000)
        const labelMap = new Map<string, string>()
        for (const citation of asRows(prepare(handle, 'SELECT label, evidence_id FROM library_citations WHERE item_id = ? AND version = ?').all(id, previousVersion))) {
          labelMap.set(String(citation.label), String(citation.evidence_id))
        }
        if (previousVersion === 1) {
          for (const link of asRows(prepare(handle, 'SELECT label, evidence_id FROM library_item_evidence WHERE item_id = ?').all(id))) {
            if (link.label != null && !labelMap.has(String(link.label))) labelMap.set(String(link.label), String(link.evidence_id))
          }
        }
        // Markers the edit introduces without a known source are removed.
        const cleaned = rewriteCitations(markdown, (label) => labelMap.has(label))
        prepare(
          handle,
          `INSERT INTO library_item_versions (item_id, version, body_markdown, body_kind, citation_style, partial, selection_json, reason, created_at)
           VALUES (?, ?, ?, 'prose', ?, 0, NULL, 'edit', ?)`
        ).run(id, version, cleaned, extractCitationLabels(cleaned).length > 0 ? 'retained' : 'none', timestamp)
        const insert = prepare(handle, 'INSERT OR IGNORE INTO library_citations (item_id, version, claim_index, evidence_id, label) VALUES (?, ?, ?, ?, ?)')
        splitClaims(cleaned).forEach((claim, claimIndex) => {
          for (const label of new Set(extractCitationLabels(claim))) {
            const evidence = labelMap.get(label)
            if (evidence) insert.run(id, version, claimIndex, evidence, label)
          }
        })
      }
      prepare(handle, 'UPDATE library_items SET current_version = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(version, timestamp, id)
      reindexItem(handle, id)
    })
    return detailSync(handle, id)!
  }

  async function getVersion(id: string, version: number): Promise<{ version: number; markdown: string; kind: string; citationStyle: string; reason: string; createdAt: number; citationMap: Record<string, string> } | null> {
    const handle = await db()
    const row = prepare(handle, 'SELECT * FROM library_item_versions WHERE item_id = ? AND version = ?').get(id, version) as Row | undefined
    if (!row) return null
    const citationMap: Record<string, string> = {}
    for (const citation of asRows(prepare(handle, 'SELECT label, evidence_id FROM library_citations WHERE item_id = ? AND version = ?').all(id, version))) {
      citationMap[String(citation.label)] = String(citation.evidence_id)
    }
    if (version === 1) {
      for (const link of asRows(prepare(handle, 'SELECT label, evidence_id FROM library_item_evidence WHERE item_id = ?').all(id))) {
        if (link.label != null && !citationMap[String(link.label)]) citationMap[String(link.label)] = String(link.evidence_id)
      }
    }
    return {
      version,
      markdown: String(row.body_markdown ?? ''),
      kind: String(row.body_kind),
      citationStyle: String(row.citation_style),
      reason: String(row.reason),
      createdAt: Number(row.created_at),
      citationMap,
    }
  }

  async function deleteItem(id: string, permanent: boolean): Promise<{ deleted: boolean; permanent: boolean; evidenceDeleted: number; evidenceShared: number }> {
    const handle = await db()
    if (!permanent) {
      await updateItem(id, { status: 'trashed' })
      return { deleted: true, permanent: false, evidenceDeleted: 0, evidenceShared: 0 }
    }
    return inTransaction(handle, () => {
      const exists = prepare(handle, 'SELECT 1 AS present FROM library_items WHERE id = ?').get(id)
      if (!exists) return { deleted: false, permanent: true, evidenceDeleted: 0, evidenceShared: 0 }
      const evidenceIds = asRows(prepare(handle, 'SELECT evidence_id FROM library_item_evidence WHERE item_id = ?').all(id)).map((row) => String(row.evidence_id))
      prepare(handle, 'DELETE FROM library_fts WHERE item_id = ?').run(id)
      prepare(handle, 'DELETE FROM library_citations WHERE item_id = ?').run(id)
      prepare(handle, 'DELETE FROM library_items WHERE id = ?').run(id)
      const gc = collectEvidence(handle, evidenceIds)
      return { deleted: true, permanent: true, evidenceDeleted: gc.deleted, evidenceShared: gc.retained }
    })
  }

  async function emptyTrash(): Promise<{ deleted: number }> {
    const handle = await db()
    const ids = asRows(prepare(handle, "SELECT id FROM library_items WHERE status = 'trashed'").all()).map((row) => String(row.id))
    for (const id of ids) await deleteItem(id, true)
    return { deleted: ids.length }
  }

  async function bulk(input: { ids: string[]; action: 'archive' | 'restore' | 'trash' | 'delete' | 'pin' | 'unpin' | 'tag' | 'untag' | 'add-to-collection' | 'remove-from-collection'; tag?: string; collectionId?: string }): Promise<{ affected: number }> {
    const handle = await db()
    const ids = Array.from(new Set(input.ids)).slice(0, 500)
    let affected = 0
    if (input.action === 'delete') {
      for (const id of ids) if ((await deleteItem(id, true)).deleted) affected += 1
      return { affected }
    }
    inTransaction(handle, () => {
      const timestamp = now()
      for (const id of ids) {
        const exists = prepare(handle, 'SELECT status FROM library_items WHERE id = ?').get(id) as Row | undefined
        if (!exists) continue
        if (input.action === 'archive' || input.action === 'restore' || input.action === 'trash') {
          const status = input.action === 'archive' ? 'archived' : input.action === 'trash' ? 'trashed' : 'active'
          prepare(
            handle,
            `UPDATE library_items SET status = ?, archived_at = CASE WHEN ? = 'archived' THEN ? ELSE NULL END,
               trashed_at = CASE WHEN ? = 'trashed' THEN ? ELSE NULL END WHERE id = ?`
          ).run(status, status, timestamp, status, timestamp, id)
        } else if (input.action === 'pin' || input.action === 'unpin') {
          prepare(handle, 'UPDATE library_items SET pinned = ? WHERE id = ?').run(input.action === 'pin' ? 1 : 0, id)
        } else if (input.action === 'tag' && input.tag) {
          for (const tag of normalizeTags([input.tag])) prepare(handle, 'INSERT OR IGNORE INTO library_tags (item_id, tag) VALUES (?, ?)').run(id, tag)
        } else if (input.action === 'untag' && input.tag) {
          prepare(handle, 'DELETE FROM library_tags WHERE item_id = ? AND tag = ? COLLATE NOCASE').run(id, input.tag)
        } else if (input.action === 'add-to-collection' && input.collectionId) {
          addMemberships(handle, id, [input.collectionId])
        } else if (input.action === 'remove-from-collection' && input.collectionId) {
          prepare(handle, 'DELETE FROM library_memberships WHERE item_id = ? AND collection_id = ?').run(id, input.collectionId)
        } else {
          continue
        }
        touchItem(handle, id)
        reindexItem(handle, id)
        affected += 1
      }
    })
    return { affected }
  }

  // ------------------------------------------------------------------------
  // Collections, memberships, tags, links, views
  // ------------------------------------------------------------------------

  async function listCollections(): Promise<LibraryCollection[]> {
    const handle = await db()
    return asRows(prepare(handle, 'SELECT * FROM library_collections ORDER BY name COLLATE NOCASE').all()).map((row) => mapCollection(handle, row))
  }

  async function createCollection(input: { name: string; description?: string; color?: string | null }): Promise<LibraryCollection> {
    const handle = await db()
    const trimmed = input.name.replace(/\s+/g, ' ').trim()
    if (!trimmed) throw new LibraryValidationError('Collection name required')
    if (prepare(handle, 'SELECT 1 AS present FROM library_collections WHERE name = ? COLLATE NOCASE').get(trimmed)) {
      throw new LibraryConflictError(`A collection named “${trimmed}” already exists.`, null)
    }
    return inTransaction(handle, () => createCollectionSync(handle, trimmed, input.description ?? '', input.color ?? null))
  }

  async function updateCollection(id: string, patch: { name?: string; description?: string; color?: string | null; expectedRevision?: number }): Promise<LibraryCollection> {
    const handle = await db()
    return inTransaction(handle, () => {
      const row = prepare(handle, 'SELECT * FROM library_collections WHERE id = ?').get(id) as Row | undefined
      if (!row) throw new LibraryNotFoundError('Collection not found')
      if (patch.expectedRevision != null && Number(row.revision) !== patch.expectedRevision) {
        throw new LibraryConflictError('This collection changed in another tab.', mapCollection(handle, row))
      }
      if (patch.name != null) {
        const name = patch.name.replace(/\s+/g, ' ').trim().slice(0, 80)
        if (!name) throw new LibraryValidationError('Collection name required')
        const clash = prepare(handle, 'SELECT id FROM library_collections WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id)
        if (clash) throw new LibraryConflictError(`A collection named “${name}” already exists.`, null)
        prepare(handle, 'UPDATE library_collections SET name = ? WHERE id = ?').run(name, id)
      }
      if (patch.description != null) prepare(handle, 'UPDATE library_collections SET description = ? WHERE id = ?').run(patch.description.slice(0, 500), id)
      if (patch.color !== undefined) prepare(handle, 'UPDATE library_collections SET color = ? WHERE id = ?').run(patch.color, id)
      prepare(handle, 'UPDATE library_collections SET revision = revision + 1, updated_at = ? WHERE id = ?').run(now(), id)
      return mapCollection(handle, prepare(handle, 'SELECT * FROM library_collections WHERE id = ?').get(id) as Row)
    })
  }

  /** Deleting a collection removes memberships only. Items are never deleted. */
  async function deleteCollection(id: string): Promise<{ deleted: boolean; itemsKept: number }> {
    const handle = await db()
    return inTransaction(handle, () => {
      const members = Number((prepare(handle, 'SELECT COUNT(*) AS count FROM library_memberships WHERE collection_id = ?').get(id) as Row | undefined)?.count ?? 0)
      const result = prepare(handle, 'DELETE FROM library_collections WHERE id = ?').run(id) as { changes?: number }
      return { deleted: Number(result.changes ?? 0) > 0, itemsKept: members }
    })
  }

  async function setMembership(itemId: string, collectionId: string, member: boolean): Promise<LibraryItemDetail> {
    const handle = await db()
    inTransaction(handle, () => {
      if (!prepare(handle, 'SELECT 1 AS present FROM library_items WHERE id = ?').get(itemId)) throw new LibraryNotFoundError()
      if (!prepare(handle, 'SELECT 1 AS present FROM library_collections WHERE id = ?').get(collectionId)) throw new LibraryNotFoundError('Collection not found')
      if (member) addMemberships(handle, itemId, [collectionId])
      else prepare(handle, 'DELETE FROM library_memberships WHERE item_id = ? AND collection_id = ?').run(itemId, collectionId)
      touchItem(handle, itemId)
    })
    return detailSync(handle, itemId)!
  }

  /** Move = remove one membership and add another, atomically. */
  async function moveItem(itemId: string, fromCollectionId: string | null, toCollectionId: string): Promise<LibraryItemDetail> {
    const handle = await db()
    inTransaction(handle, () => {
      if (!prepare(handle, 'SELECT 1 AS present FROM library_items WHERE id = ?').get(itemId)) throw new LibraryNotFoundError()
      if (!prepare(handle, 'SELECT 1 AS present FROM library_collections WHERE id = ?').get(toCollectionId)) throw new LibraryNotFoundError('Collection not found')
      if (fromCollectionId) prepare(handle, 'DELETE FROM library_memberships WHERE item_id = ? AND collection_id = ?').run(itemId, fromCollectionId)
      addMemberships(handle, itemId, [toCollectionId])
      touchItem(handle, itemId)
    })
    return detailSync(handle, itemId)!
  }

  async function listTags(): Promise<Array<{ tag: string; count: number }>> {
    const handle = await db()
    return asRows(prepare(
      handle,
      `SELECT t.tag, COUNT(*) AS count FROM library_tags t JOIN library_items i ON i.id = t.item_id
       WHERE i.status <> 'trashed' GROUP BY t.tag COLLATE NOCASE ORDER BY count DESC, t.tag LIMIT 200`
    ).all()).map((row) => ({ tag: String(row.tag), count: Number(row.count) }))
  }

  async function linkItems(fromItem: string, toItem: string, relation = 'related'): Promise<LibraryItemDetail> {
    const handle = await db()
    if (fromItem === toItem) throw new LibraryValidationError('An item cannot link to itself')
    inTransaction(handle, () => {
      for (const id of [fromItem, toItem]) if (!prepare(handle, 'SELECT 1 AS present FROM library_items WHERE id = ?').get(id)) throw new LibraryNotFoundError()
      prepare(
        handle,
        `INSERT INTO library_links (from_item, to_item, relation, origin, created_at) VALUES (?, ?, ?, 'user', ?)
         ON CONFLICT(from_item, to_item) DO UPDATE SET relation = excluded.relation, origin = 'user'`
      ).run(fromItem, toItem, relation.slice(0, 40) || 'related', now())
      touchItem(handle, fromItem)
    })
    return detailSync(handle, fromItem)!
  }

  async function unlinkItems(fromItem: string, toItem: string): Promise<LibraryItemDetail> {
    const handle = await db()
    inTransaction(handle, () => {
      prepare(handle, 'DELETE FROM library_links WHERE (from_item = ? AND to_item = ?) OR (from_item = ? AND to_item = ?)').run(fromItem, toItem, toItem, fromItem)
      touchItem(handle, fromItem)
    })
    const detail = detailSync(handle, fromItem)
    if (!detail) throw new LibraryNotFoundError()
    return detail
  }

  /**
   * Related saved items by lexical overlap with this item's title, question,
   * tags, and note. These are suggestions: nothing is stored until the user
   * confirms one, which creates a user link.
   */
  async function suggestRelated(id: string, limit = 6): Promise<Array<{ itemId: string; title: string; reason: string; score: number }>> {
    const handle = await db()
    const item = prepare(handle, 'SELECT title, question, note FROM library_items WHERE id = ?').get(id) as Row | undefined
    if (!item) return []
    const match = ftsQueryFor(`${String(item.title)} ${String(item.question)} ${String(item.note ?? '').slice(0, 300)}`)
    if (!match) return []
    const linked = new Set(asRows(prepare(handle, 'SELECT to_item AS id FROM library_links WHERE from_item = ? UNION SELECT from_item FROM library_links WHERE to_item = ?').all(id, id)).map((row) => String(row.id)))
    const rows = asRows(prepare(
      handle,
      `WITH r AS MATERIALIZED (
         SELECT item_id, facet, bm25(library_fts, 0, 0, 0, 3.0, 1.0) AS rank FROM library_fts WHERE library_fts MATCH ?
       )
       SELECT i.id, i.title, MIN(r.rank) AS rank
       FROM r JOIN library_items i ON i.id = r.item_id
       WHERE i.id <> ? AND i.status = 'active' AND r.facet IN ('title', 'answer', 'note', 'excerpt')
       GROUP BY i.id ORDER BY rank LIMIT ?`
    ).all(match, id, limit + linked.size))
    return rows.filter((row) => !linked.has(String(row.id))).slice(0, limit).map((row) => ({
      itemId: String(row.id),
      title: String(row.title),
      reason: 'Shares terms with this item (lexical match, not confirmed).',
      score: Number((-Number(row.rank)).toFixed(4)),
    }))
  }

  async function listViews(): Promise<Array<{ id: string; name: string; filter: LibraryListQuery; createdAt: number }>> {
    const handle = await db()
    return asRows(prepare(handle, 'SELECT * FROM library_views ORDER BY created_at').all()).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      filter: parseJson<LibraryListQuery>(row.filter_json, {}),
      createdAt: Number(row.created_at),
    }))
  }

  async function saveView(input: { name: string; filter: LibraryListQuery }): Promise<{ id: string; name: string; filter: LibraryListQuery; createdAt: number }> {
    const handle = await db()
    const name = input.name.replace(/\s+/g, ' ').trim().slice(0, 80)
    if (!name) throw new LibraryValidationError('View name required')
    const filter: LibraryListQuery = { ...input.filter }
    delete filter.cursor
    delete filter.limit
    const id = crypto.randomUUID()
    const createdAt = now()
    prepare(handle, 'INSERT INTO library_views (id, name, filter_json, created_at) VALUES (?, ?, ?, ?)').run(id, name, JSON.stringify(filter), createdAt)
    return { id, name, filter, createdAt }
  }

  async function deleteView(id: string): Promise<boolean> {
    const handle = await db()
    const result = prepare(handle, 'DELETE FROM library_views WHERE id = ?').run(id) as { changes?: number }
    return Number(result.changes ?? 0) > 0
  }

  // ------------------------------------------------------------------------
  // Recall
  // ------------------------------------------------------------------------

  /**
   * Saved knowledge candidates for a query. Retained source excerpts are the
   * factual currency. User notes establish what the user recorded. Saved AI
   * answers can locate prior work but are labelled as prior answers and never
   * count as independent evidence. Observations shared by several items are
   * returned once with every owner in `savedIn`.
   */
  async function recall(query: string, recallOptions: { collectionIds?: string[]; includeArchived?: boolean; limit?: number } = {}): Promise<RecallCandidate[]> {
    const handle = await db()
    const tokens = Array.from(new Set(tokenizeQuery(query)))
    if (tokens.length === 0) return []
    const match = tokens.slice(0, 16).map((token) => `"${token}"`).join(' OR ')
    const statuses = recallOptions.includeArchived ? ['active', 'archived'] : ['active']
    const collectionIds = recallOptions.collectionIds?.filter(Boolean) ?? []
    const rows = asRows(prepare(
      handle,
      `SELECT f.item_id, f.facet, f.evidence_id, f.title, f.body, bm25(library_fts, 0, 0, 0, 2.0, 1.0) AS rank,
              i.title AS item_title, i.captured_at, i.answer_status, i.status
       FROM library_fts f JOIN library_items i ON i.id = f.item_id
       WHERE library_fts MATCH ?
         AND i.status IN (${statuses.map(() => '?').join(', ')})
         AND f.facet IN ('excerpt', 'note', 'answer', 'title')
         AND i.answer_status <> 'failed_draft'
         ${collectionIds.length > 0 ? `AND EXISTS (SELECT 1 FROM library_memberships m WHERE m.item_id = i.id AND m.collection_id IN (${collectionIds.map(() => '?').join(', ')}))` : ''}
       ORDER BY rank LIMIT 80`
    ).all(match, ...statuses, ...collectionIds))
    if (rows.length === 0) return []

    const coverageFloor = tokens.length <= 1 ? 1 : tokens.length === 2 ? 0.5 : tokens.length === 3 ? 0.42 : tokens.length === 4 ? 0.34 : 0.26
    const coverage = (value: string) => {
      const present = new Set(tokenizeQuery(value))
      return tokens.filter((token) => present.has(token)).length / tokens.length
    }
    const byEvidence = new Map<string, RecallCandidate>()
    const byItemFacet = new Map<string, RecallCandidate>()
    const titleHits = new Map<string, number>()
    for (const row of rows) {
      const facet = String(row.facet)
      const itemId = String(row.item_id)
      const score = -Number(row.rank)
      if (facet === 'title') {
        titleHits.set(itemId, Math.max(titleHits.get(itemId) ?? 0, score))
        continue
      }
      const bodyText = String(row.body ?? '')
      const titleText = String(row.title ?? '')
      const queryCoverage = coverage(`${titleText} ${bodyText}`)
      if (queryCoverage < coverageFloor) continue
      const base = {
        itemId,
        itemTitle: String(row.item_title ?? ''),
        savedIn: [itemId],
        savedAt: Number(row.captured_at ?? 0),
        answerStatus: String(row.answer_status) as AnswerStatus,
        score,
        queryCoverage,
        queryTermCount: tokens.length,
      }
      if (facet === 'excerpt' && row.evidence_id != null) {
        const evidenceKey = String(row.evidence_id)
        const evidence = prepare(handle, 'SELECT * FROM library_evidence WHERE id = ?').get(evidenceKey) as Row | undefined
        if (!evidence) continue
        // One observation shared by several items is one candidate.
        const identity = String(evidence.identity)
        const existing = byEvidence.get(identity)
        if (existing) {
          if (!existing.savedIn.includes(itemId)) existing.savedIn.push(itemId)
          existing.score = Math.max(existing.score, score)
          continue
        }
        byEvidence.set(identity, {
          ...base,
          type: 'saved-excerpt',
          evidenceId: evidenceKey,
          title: String(evidence.title ?? titleText),
          text: bodyText.slice(0, 1800),
          url: evidence.url == null ? null : String(evidence.url),
          canonicalUrl: evidence.canonical_url == null ? null : String(evidence.canonical_url),
          filePath: evidence.file_path == null ? null : String(evidence.file_path),
          startLine: evidence.start_line == null ? null : Number(evidence.start_line),
          endLine: evidence.end_line == null ? null : Number(evidence.end_line),
          publishedDate: evidence.published_date == null ? null : String(evidence.published_date),
          retrievedAt: evidence.retrieved_at == null ? null : Number(evidence.retrieved_at),
        })
        continue
      }
      const key = `${itemId}:${facet}`
      if (byItemFacet.has(key)) continue
      const passage = facet === 'answer' ? bestPassage(bodyText, tokens) : bodyText.slice(0, 1200)
      byItemFacet.set(key, {
        ...base,
        type: facet === 'note' ? 'saved-note' : 'saved-answer',
        evidenceId: null,
        title: String(row.item_title ?? titleText),
        text: passage,
        url: null,
        canonicalUrl: null,
        filePath: null,
        startLine: null,
        endLine: null,
        publishedDate: null,
        retrievedAt: null,
      })
    }
    const weighted = [...byEvidence.values(), ...byItemFacet.values()].map((candidate) => {
      const typeWeight = candidate.type === 'saved-excerpt' ? 1 : candidate.type === 'saved-note' ? 0.9 : 0.7
      const titleBoost = titleHits.has(candidate.itemId) ? 0.15 : 0
      return { ...candidate, score: Number((candidate.score * typeWeight * (1 + titleBoost) * (0.6 + 0.4 * candidate.queryCoverage)).toFixed(6)) }
    })
    weighted.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId))
    // At most one prior-answer passage per item, and prior answers never
    // outnumber retained evidence in the recall set.
    const selected: RecallCandidate[] = []
    const answersPerItem = new Set<string>()
    for (const candidate of weighted) {
      if (candidate.type === 'saved-answer') {
        if (answersPerItem.has(candidate.itemId)) continue
        answersPerItem.add(candidate.itemId)
      }
      selected.push(candidate)
      if (selected.length >= (recallOptions.limit ?? 8)) break
    }
    return selected
  }

  function bestPassage(body: string, tokens: string[]): string {
    const paragraphs = body.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean)
    let best = paragraphs[0] ?? ''
    let bestHits = -1
    for (const paragraph of paragraphs) {
      const present = new Set(tokenizeQuery(paragraph))
      const hits = tokens.filter((token) => present.has(token)).length
      if (hits > bestHits) {
        best = paragraph
        bestHits = hits
      }
    }
    return best.slice(0, 1200)
  }

  async function evidenceById(id: string): Promise<(LibraryEvidenceView & { snapshot: string | null; owners: Array<{ itemId: string; title: string; retainExcerpt: boolean }> }) | null> {
    const handle = await db()
    const row = prepare(handle, 'SELECT * FROM library_evidence WHERE id = ?').get(id) as Row | undefined
    if (!row) return null
    const owners = asRows(prepare(
      handle,
      `SELECT ie.item_id, ie.retain_excerpt, ie.retain_snapshot, i.title FROM library_item_evidence ie
       JOIN library_items i ON i.id = ie.item_id WHERE ie.evidence_id = ? AND i.status <> 'trashed'`
    ).all(id))
    if (owners.length === 0) return null
    const retained = owners.some((owner) => Number(owner.retain_excerpt) === 1)
    const snapshotRetained = owners.some((owner) => Number(owner.retain_snapshot) === 1)
    return {
      id,
      kind: String(row.kind) as LibraryEvidenceView['kind'],
      label: null,
      role: 'selected',
      position: 0,
      retainExcerpt: retained,
      retainSnapshot: snapshotRetained,
      url: row.url == null ? null : String(row.url),
      domain: row.domain == null ? null : String(row.domain),
      title: String(row.title ?? ''),
      filePath: row.file_path == null ? null : String(row.file_path),
      resourceLabel: row.resource_label == null ? null : String(row.resource_label),
      startLine: row.start_line == null ? null : Number(row.start_line),
      endLine: row.end_line == null ? null : Number(row.end_line),
      publishedDate: row.published_date == null ? null : String(row.published_date),
      sourceModifiedAt: row.source_modified_at == null ? null : Number(row.source_modified_at),
      retrievedAt: row.retrieved_at == null ? null : Number(row.retrieved_at),
      indexedAt: row.indexed_at == null ? null : Number(row.indexed_at),
      engines: parseJson<string[]>(row.engines_json, []),
      excerpt: retained && row.excerpt != null ? String(row.excerpt) : null,
      excerptKind: retained ? String(row.excerpt_kind) as LibraryEvidenceView['excerptKind'] : 'none',
      contentHash: row.content_hash == null ? null : String(row.content_hash),
      hasSnapshot: snapshotRetained && row.snapshot != null,
      snapshot: snapshotRetained && row.snapshot != null ? String(row.snapshot) : null,
      sharedWith: owners.length,
      owners: owners.map((owner) => ({ itemId: String(owner.item_id), title: String(owner.title), retainExcerpt: Number(owner.retain_excerpt) === 1 })),
    }
  }

  /** Saved hosts the user deliberately kept evidence from, counted once per item. */
  async function hostPreferences(): Promise<Map<string, number>> {
    const handle = await db()
    const preferences = new Map<string, number>()
    for (const row of asRows(prepare(
      handle,
      `SELECT DISTINCT ie.item_id, e.domain FROM library_item_evidence ie
       JOIN library_evidence e ON e.id = ie.evidence_id JOIN library_items i ON i.id = ie.item_id
       WHERE e.domain IS NOT NULL AND i.status = 'active' AND i.answer_status <> 'failed_draft'`
    ).all())) {
      const host = String(row.domain)
      preferences.set(host, (preferences.get(host) ?? 0) + 1)
    }
    return preferences
  }

  async function stats(): Promise<Record<string, number>> {
    const handle = await db()
    const row = prepare(
      handle,
      `SELECT
         COALESCE(SUM(status = 'active'), 0) AS active,
         COALESCE(SUM(status = 'archived'), 0) AS archived,
         COALESCE(SUM(status = 'trashed'), 0) AS trashed,
         COALESCE(SUM(size_bytes), 0) AS bytes,
         COALESCE(SUM(origin IN ('legacy-server', 'legacy-browser')), 0) AS legacy
       FROM library_items`
    ).get() as Row | undefined
    const evidence = prepare(handle, 'SELECT COUNT(*) AS count, COALESCE(SUM(excerpt IS NOT NULL), 0) AS excerpts FROM library_evidence').get() as Row | undefined
    const collections = prepare(handle, 'SELECT COUNT(*) AS count FROM library_collections').get() as Row | undefined
    return {
      active: Number(row?.active ?? 0),
      archived: Number(row?.archived ?? 0),
      trashed: Number(row?.trashed ?? 0),
      bytes: Number(row?.bytes ?? 0),
      legacy: Number(row?.legacy ?? 0),
      evidence: Number(evidence?.count ?? 0),
      evidenceWithText: Number(evidence?.excerpts ?? 0),
      collections: Number(collections?.count ?? 0),
    }
  }

  // ------------------------------------------------------------------------
  // Legacy conversion
  // ------------------------------------------------------------------------

  type LegacyItem = {
    id?: unknown
    query?: unknown
    answer?: unknown
    sources?: unknown
    localSources?: unknown
    researchPlan?: unknown
    mode?: unknown
    createdAt?: unknown
  }

  function legacyCapture(item: LegacyItem): { capture: SaveCapture; kind: SaveKind; createdAt: number; researchPlan: string[] } {
    const mode = item.mode === 'research' || item.mode === 'search' ? item.mode : 'ai'
    const sources = Array.isArray(item.sources) ? item.sources : []
    const web = sources.flatMap((source) => {
      if (!source || typeof source !== 'object') return []
      const record = source as Record<string, unknown>
      const url = text(record.url, 3000)
      if (!/^https?:\/\//i.test(url)) return []
      return [{
        title: text(record.title, 500) || url,
        url,
        snippet: text(record.snippet, 6000),
        publishedDate: text(record.publishedDate, 100) || undefined,
        engines: Array.isArray(record.engines) ? record.engines.filter((value): value is string => typeof value === 'string').slice(0, 12) : undefined,
        sourceType: record.sourceType === 'history' || record.kind === 'history' ? 'history' as const : 'web' as const,
      }]
    })
    const localFromFederated = sources.flatMap((source) => {
      if (!source || typeof source !== 'object') return []
      const record = source as Record<string, unknown>
      const filePath = text(record.filePath, 4000)
      if (!filePath) return []
      return [{
        filePath,
        fileName: text(record.fileName, 500) || filePath.split('/').pop() || filePath,
        content: text(record.snippet, 6000),
        startLine: Number.isFinite(Number(record.startLine)) ? Number(record.startLine) : undefined,
        endLine: Number.isFinite(Number(record.endLine)) ? Number(record.endLine) : undefined,
        resourceLabel: text(record.resourceLabel, 100) || undefined,
      }]
    })
    const local = (Array.isArray(item.localSources) ? item.localSources : []).flatMap((source) => {
      if (!source || typeof source !== 'object') return []
      const record = source as Record<string, unknown>
      const filePath = text(record.filePath, 4000)
      if (!filePath) return []
      return [{
        filePath,
        fileName: text(record.fileName, 500) || filePath.split('/').pop() || filePath,
        content: text(record.content, 6000),
        startLine: Number.isFinite(Number(record.startLine)) ? Number(record.startLine) : undefined,
        endLine: Number.isFinite(Number(record.endLine)) ? Number(record.endLine) : undefined,
        resourceId: text(record.resourceId, 120) || undefined,
        resourceLabel: text(record.resourceLabel, 100) || undefined,
        indexedAt: Number.isFinite(Number(record.indexedAt)) ? Number(record.indexedAt) : undefined,
        modifiedAt: Number.isFinite(Number(record.modifiedAt)) ? Number(record.modifiedAt) : undefined,
      }]
    })
    const createdAt = Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : now()
    const researchPlan = Array.isArray(item.researchPlan) ? item.researchPlan.filter((value): value is string => typeof value === 'string').slice(0, 20) : []
    return {
      kind: mode === 'research' ? 'research' : mode === 'search' ? 'search' : 'answer',
      createdAt,
      researchPlan,
      capture: {
        question: text(item.query, 1000) || 'Untitled saved answer',
        mode,
        answerMarkdown: text(item.answer, 300_000),
        sources: { web, local: [...local, ...localFromFederated] },
        trail: researchPlan.length > 0 ? { plan: researchPlan } : undefined,
        capturedAt: createdAt,
      },
    }
  }

  function legacyFingerprint(item: LegacyItem): string {
    return sha1(`${text(item.query, 1000)}\n${text(item.answer, 300_000)}\n${JSON.stringify(item.sources ?? [])}\n${JSON.stringify(item.localSources ?? [])}`)
  }

  /**
   * Converts one pre-1.2 saved answer. Nothing was selectively saved before
   * v1.2, so every stored source and passage is kept. Fields the old format
   * never recorded are listed as unavailable rather than invented.
   */
  function convertLegacyItem(handle: SqliteDatabase, item: LegacyItem, origin: 'legacy-server' | 'legacy-browser'): { id: string; outcome: 'imported' | 'duplicate' | 'variant' | 'invalid' } {
    const rawId = text(item.id, 100).trim()
    if (!rawId || typeof item.answer !== 'string' || !text(item.query, 1000).trim()) return { id: rawId, outcome: 'invalid' }
    const fingerprint = legacyFingerprint(item)
    const existing = prepare(handle, 'SELECT id, ledger_json FROM library_items WHERE id = ?').get(rawId) as Row | undefined
    let id = rawId
    let outcome: 'imported' | 'variant' = 'imported'
    if (existing) {
      const ledger = parseJson<Record<string, unknown>>(existing.ledger_json, {})
      if (ledger.legacyFingerprint === fingerprint) return { id: rawId, outcome: 'duplicate' }
      id = `${rawId}~${origin === 'legacy-browser' ? 'browser' : 'server'}-variant`
      const variant = prepare(handle, 'SELECT ledger_json FROM library_items WHERE id = ?').get(id) as Row | undefined
      if (variant) return { id, outcome: 'duplicate' }
      outcome = 'variant'
    }
    const converted = legacyCapture(item)
    const plan = planSave(converted.capture, 'custom', {
      answer: 'full', citations: true, excerpts: 'all', links: true, localPointers: true, trail: true, runtime: false, snapshots: false,
    }, converted.kind)
    plan.answerStatus = 'legacy'
    plan.omissions = [
      { field: 'answer status', reason: 'Not recorded before v1.2; this answer was saved without a verified grounding result.' },
      { field: 'model and timings', reason: 'Not recorded before v1.2.' },
      { field: 'search scope', reason: 'Not recorded before v1.2.' },
      ...(converted.researchPlan.length === 0 ? [{ field: 'research trail', reason: 'Not recorded before v1.2.' }] : []),
      ...(outcome === 'variant' ? [{ field: 'identity', reason: `A different saved copy already used id ${rawId}; this copy was kept as a separate variant.` }] : []),
    ]
    insertPlannedItem(handle, {
      id,
      kind: converted.kind,
      plan,
      capture: converted.capture,
      preset: 'legacy',
      components: {},
      title: converted.capture.question.slice(0, 160),
      note: '',
      tags: [],
      pinned: false,
      origin,
      clientRequestId: null,
      capturedAt: converted.createdAt,
      createdAt: converted.createdAt,
      ledgerExtra: { legacyFingerprint: fingerprint, legacyId: rawId },
    })
    reindexItem(handle, id)
    return { id, outcome }
  }

  function convertLegacyServerRows(handle: SqliteDatabase): void {
    const rows = asRows(prepare(handle, 'SELECT * FROM legacy_collections_v1 ORDER BY created_at').all())
    if (rows.length === 0) return
    const done = prepare(handle, "SELECT value FROM app_meta WHERE key = 'library_legacy_server_conversion'").get() as Row | undefined
    if (done && Number(parseJson<{ rows?: number }>(done.value, {}).rows ?? -1) === rows.length) return
    inTransaction(handle, () => {
      const outcomes = { imported: 0, duplicate: 0, variant: 0, invalid: 0 }
      for (const row of rows) {
        const result = convertLegacyItem(handle, {
          id: row.id,
          query: row.query,
          answer: row.answer,
          sources: parseJson<unknown[]>(row.sources_json, []),
          localSources: parseJson<unknown[] | undefined>(row.local_sources_json, undefined),
          researchPlan: parseJson<string[] | undefined>(row.research_plan_json, undefined),
          mode: row.mode,
          createdAt: row.created_at,
        }, 'legacy-server')
        outcomes[result.outcome] += 1
      }
      prepare(
        handle,
        `INSERT INTO app_meta (key, value, updated_at) VALUES ('library_legacy_server_conversion', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(JSON.stringify({ rows: rows.length, ...outcomes }), now())
    })
  }

  /** Browser-persisted v1 saves, uploaded once by the client. Idempotent. */
  async function importLegacy(items: unknown[], origin: 'legacy-server' | 'legacy-browser' = 'legacy-browser'): Promise<{ imported: number; duplicate: number; variant: number; invalid: number; ids: string[] }> {
    if (!Array.isArray(items)) throw new LibraryValidationError('Import items must be an array')
    validateLibraryImport(items)
    const handle = await db()
    const outcomes = { imported: 0, duplicate: 0, variant: 0, invalid: 0 }
    const ids: string[] = []
    inTransaction(handle, () => {
      for (const item of items) {
        if (!item || typeof item !== 'object') {
          outcomes.invalid += 1
          continue
        }
        const result = convertLegacyItem(handle, item as LegacyItem, origin)
        outcomes[result.outcome] += 1
        if (result.outcome !== 'invalid') ids.push(result.id)
      }
    })
    return { ...outcomes, ids }
  }

  /** Legacy-shaped rows for v1.1 clients and backups. */
  async function legacyView(): Promise<Array<Record<string, unknown>>> {
    const handle = await db()
    const rows = asRows(prepare(handle, "SELECT id FROM library_items WHERE status = 'active' AND kind IN ('answer', 'research', 'search') ORDER BY created_at DESC LIMIT 500").all())
    return rows.flatMap((row) => {
      const detail = detailSync(handle, String(row.id))
      if (!detail) return []
      return [{
        id: detail.id,
        query: detail.question,
        answer: detail.body.markdown,
        sources: detail.evidence.filter((item) => item.kind !== 'local').map((item) => ({ title: item.title, url: item.url, snippet: item.excerpt ?? '' })),
        localSources: detail.evidence.filter((item) => item.kind === 'local').map((item) => ({
          filePath: item.filePath, fileName: item.title, content: item.excerpt ?? '', startLine: item.startLine ?? undefined, endLine: item.endLine ?? undefined,
        })),
        researchPlan: Array.isArray((detail.ledger.trail as { plan?: unknown } | undefined)?.plan) ? (detail.ledger.trail as { plan: string[] }).plan : undefined,
        mode: detail.mode === 'research' || detail.mode === 'search' ? detail.mode : 'ai',
        createdAt: detail.createdAt,
      }]
    })
  }

  // ------------------------------------------------------------------------
  // Export and import
  // ------------------------------------------------------------------------

  type ExportOptions = { ids?: string[]; collectionId?: string; includeTrashed?: boolean; include?: { provenance?: boolean; excerpts?: boolean; notes?: boolean; trail?: boolean; localPaths?: boolean } }

  async function exportItems(exportOptions: ExportOptions = {}): Promise<{ items: LibraryItemDetail[]; collections: LibraryCollection[] }> {
    const handle = await db()
    const where: string[] = []
    const values: SqlValue[] = []
    if (!exportOptions.includeTrashed) where.push("status <> 'trashed'")
    if (exportOptions.ids?.length) {
      where.push(`id IN (${exportOptions.ids.map(() => '?').join(', ')})`)
      values.push(...exportOptions.ids)
    }
    if (exportOptions.collectionId) {
      where.push('EXISTS (SELECT 1 FROM library_memberships m WHERE m.item_id = library_items.id AND m.collection_id = ?)')
      values.push(exportOptions.collectionId)
    }
    const ids = asRows(prepare(handle, `SELECT id FROM library_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at`).all(...values)).map((row) => String(row.id))
    const items = ids.map((id) => detailSync(handle, id)).filter((item): item is LibraryItemDetail => item != null)
    const include = { provenance: true, excerpts: true, notes: true, trail: true, localPaths: true, ...(exportOptions.include ?? {}) }
    const filtered = items.map((item) => ({
      ...item,
      note: include.notes ? item.note : '',
      ledger: include.trail ? item.ledger : {},
      evidence: include.provenance
        ? item.evidence.map((evidence) => ({
            ...evidence,
            excerpt: include.excerpts ? evidence.excerpt : null,
            filePath: include.localPaths ? evidence.filePath : evidence.filePath ? `…/${evidence.filePath.split('/').slice(-2).join('/')}` : null,
          }))
        : [],
    }))
    const collectionIds = new Set(filtered.flatMap((item) => item.collections.map((collection) => collection.id)))
    const collections = (await listCollections()).filter((collection) => collectionIds.has(collection.id) || exportOptions.collectionId === collection.id)
    return { items: filtered, collections }
  }

  async function exportPreview(exportOptions: ExportOptions = {}): Promise<Record<string, number>> {
    const { items } = await exportItems({ ...exportOptions, include: { provenance: true, excerpts: true, notes: true, trail: true, localPaths: true } })
    return {
      items: items.length,
      notes: items.filter((item) => item.note.trim()).length,
      excerpts: items.reduce((total, item) => total + item.evidence.filter((evidence) => evidence.excerpt).length, 0),
      localPaths: items.reduce((total, item) => total + item.evidence.filter((evidence) => evidence.filePath).length, 0),
      historyUrls: items.reduce((total, item) => total + item.evidence.filter((evidence) => evidence.kind === 'history').length, 0),
      trails: items.filter((item) => Object.keys(item.ledger).length > 0).length,
      failedDrafts: items.filter((item) => item.answerStatus === 'failed_draft').length,
    }
  }

  /**
   * Imports a `keepindex-library` v1 export. Identical items are skipped;
   * an item whose id exists with different content becomes a new variant.
   */
  async function importExport(payload: unknown): Promise<{ imported: number; skipped: number; variants: number; collections: number }> {
    validateLibraryImport(payload)
    if (!payload || typeof payload !== 'object') throw new LibraryValidationError('Not a KeepIndex library export')
    const record = payload as { schema?: unknown; version?: unknown; items?: unknown; collections?: unknown }
    if (record.schema !== 'keepindex-library' || record.version !== 1 || !Array.isArray(record.items)) {
      throw new LibraryValidationError('Not a supported KeepIndex library export (expected keepindex-library version 1)')
    }
    if (Array.isArray(record.collections) && record.collections.length > 500) throw new LibraryValidationError('Import accepts at most 500 collections')
    for (const raw of record.items) {
      const item = raw as Record<string, unknown>
      const body = item.body as Record<string, unknown> | undefined
      if (typeof item.id !== 'string' || !item.id.trim() || typeof item.title !== 'string'
        || !body || typeof body.markdown !== 'string'
        || !['answer', 'research', 'search', 'passage', 'source', 'sources', 'note'].includes(String(item.kind))) {
        throw new LibraryValidationError('Invalid library item')
      }
    }
    const handle = await db()
    const rawItems = record.items as unknown[]
    let imported = 0
    let skipped = 0
    let variants = 0
    let collectionsCreated = 0
    const collectionIdMap = new Map<string, string>()
    inTransaction(handle, () => {
      for (const raw of Array.isArray(record.collections) ? record.collections.slice(0, 500) : []) {
        if (!raw || typeof raw !== 'object') continue
        const collection = raw as { id?: unknown; name?: unknown; description?: unknown; color?: unknown }
        const name = text(collection.name, 80).trim()
        if (!name) continue
        const before = prepare(handle, 'SELECT id FROM library_collections WHERE name = ? COLLATE NOCASE').get(name) as Row | undefined
        const created = before ? { id: String(before.id) } : createCollectionSync(handle, name, text(collection.description, 500), typeof collection.color === 'string' ? collection.color : null)
        if (!before) collectionsCreated += 1
        if (typeof collection.id === 'string') collectionIdMap.set(collection.id, created.id)
      }
    })

    const BATCH_SIZE = 10
    const itemsToProcess = rawItems.slice(0, 5000)
    for (let i = 0; i < itemsToProcess.length; i += BATCH_SIZE) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 0))
      }
      const batch = itemsToProcess.slice(i, i + BATCH_SIZE)
      inTransaction(handle, () => {
        for (const raw of batch) {
          if (!raw || typeof raw !== 'object') continue
          const item = raw as LibraryItemDetail
          if (typeof item.id !== 'string' || typeof item.title !== 'string' || !item.body) continue
          const evidence = Array.isArray(item.evidence) ? item.evidence : []
          const fingerprint = sha1(`${item.kind}\n${item.question}\n${item.body.markdown}\n${evidence.map((entry) => `${entry.kind}:${entry.url ?? entry.filePath}:${entry.excerpt ?? '-'}`).sort().join('|')}`)
          const existing = prepare(handle, 'SELECT ledger_json FROM library_items WHERE id = ?').get(item.id) as Row | undefined
          let id = item.id
          if (existing) {
            if (parseJson<Record<string, unknown>>(existing.ledger_json, {}).importFingerprint === fingerprint || existing != null && sameExportFingerprint(handle, item.id, fingerprint)) {
              skipped += 1
              continue
            }
            id = `${item.id}~import-${fingerprint.slice(0, 8)}`
            if (prepare(handle, 'SELECT 1 AS present FROM library_items WHERE id = ?').get(id)) {
              skipped += 1
              continue
            }
            variants += 1
          }
          const capture: SaveCapture = {
            question: text(item.question, 2000),
            mode: item.mode === 'research' || item.mode === 'search' || item.mode === 'chat' ? item.mode : 'ai',
            answerMarkdown: text(item.body.markdown, 300_000),
            sources: {
              web: evidence.filter((entry) => entry.kind !== 'local' && entry.url).map((entry) => ({
                title: entry.title, url: entry.url!, snippet: entry.excerpt ?? '', publishedDate: entry.publishedDate ?? undefined,
                engines: entry.engines, sourceType: entry.kind === 'history' ? 'history' as const : 'web' as const,
                evidenceKind: entry.excerptKind === 'fetched' ? 'fetched' as const : 'snippet' as const,
                retrievedAt: entry.retrievedAt ?? undefined,
              })),
              local: evidence.filter((entry) => entry.kind === 'local' && entry.filePath).map((entry) => ({
                filePath: entry.filePath!, fileName: entry.title, content: entry.excerpt ?? '', startLine: entry.startLine ?? undefined,
                endLine: entry.endLine ?? undefined, resourceLabel: entry.resourceLabel ?? undefined, indexedAt: entry.indexedAt ?? undefined,
                modifiedAt: entry.sourceModifiedAt ?? undefined,
              })),
            },
            trail: (item.ledger?.trail as SaveCapture['trail']) ?? undefined,
            runtime: item.runtime as SaveCapture['runtime'],
            scope: item.scope as SaveCapture['scope'],
            capturedAt: Number(item.capturedAt) || now(),
          }
          // Relabel exported evidence to the capture's label scheme so the
          // exported body's citations resolve to the same observations.
          const webLabels = new Map<string, string>()
          const localLabels = new Map<string, string>()
          evidence.filter((entry) => entry.kind !== 'local' && entry.url).forEach((entry, index) => { if (entry.label) webLabels.set(entry.label, String(index + 1)) })
          evidence.filter((entry) => entry.kind === 'local' && entry.filePath).forEach((entry, index) => { if (entry.label) localLabels.set(entry.label, `L${index + 1}`) })
          const relabel = (label: string) => webLabels.get(label) ?? localLabels.get(label) ?? null
          capture.answerMarkdown = mapCitations(capture.answerMarkdown ?? '', relabel)
          const plan = planSave(capture, 'custom', {
            answer: capture.answerMarkdown ? 'full' : 'none',
            citations: item.body.citationStyle === 'retained',
            excerpts: 'all',
            links: true,
            localPointers: true,
            trail: Boolean(capture.trail),
            runtime: Boolean(item.runtime && Object.keys(item.runtime).length > 0),
            snapshots: false,
          }, item.kind)
          plan.answerStatus = item.answerStatus ?? 'unverified'
          plan.omissions = Array.isArray(item.omissions) ? item.omissions : plan.omissions
          for (const planned of plan.evidence) {
            const source = evidence.find((entry) => (entry.url && entry.url === planned.url) || (entry.filePath && entry.filePath === planned.filePath && (entry.startLine ?? undefined) === planned.startLine))
            if (source) {
              planned.retainExcerpt = source.retainExcerpt && Boolean(source.excerpt)
              planned.role = source.role
              if (!planned.retainExcerpt) {
                planned.excerpt = undefined
                planned.excerptKind = 'none'
              }
            }
          }
          insertPlannedItem(handle, {
            id,
            kind: item.kind,
            plan,
            capture,
            preset: item.preset ?? 'import',
            components: item.components ?? {},
            title: text(item.title, 300) || 'Imported item',
            note: text(item.note, 20_000),
            tags: normalizeTags(item.tags),
            pinned: item.pinned === true,
            origin: 'import',
            clientRequestId: null,
            capturedAt: Number(item.capturedAt) || now(),
            createdAt: Number(item.createdAt) || now(),
            status: item.status === 'archived' ? 'archived' : 'active',
            ledgerExtra: { ...(item.ledger ?? {}), importFingerprint: fingerprint },
          })
          const memberships = (item.collections ?? []).map((collection) => collectionIdMap.get(collection.id)).filter((value): value is string => Boolean(value))
          addMemberships(handle, id, memberships)
          reindexItem(handle, id)
          imported += 1
        }
      })
    }
    return { imported, skipped, variants, collections: collectionsCreated }
  }

  function sameExportFingerprint(handle: SqliteDatabase, id: string, fingerprint: string): boolean {
    const detail = detailSync(handle, id)
    if (!detail) return false
    return sha1(`${detail.kind}\n${detail.question}\n${detail.body.markdown}\n${detail.evidence.map((entry) => `${entry.kind}:${entry.url ?? entry.filePath}:${entry.excerpt ?? '-'}`).sort().join('|')}`) === fingerprint
  }

  async function clearAll(): Promise<void> {
    const handle = await db()
    inTransaction(handle, () => {
      for (const table of ['library_fts', 'library_citations', 'library_links', 'library_tags', 'library_memberships', 'library_item_evidence',
        'library_item_versions', 'library_items', 'library_evidence', 'library_collections', 'library_views']) {
        handle.exec(`DELETE FROM ${table};`)
      }
    })
  }

  async function rebuildIndex(): Promise<number> {
    return rebuildIndexInBatches(await db())
  }

  return {
    listItems,
    getItem,
    getVersion,
    saveItem,
    createNote,
    updateItem,
    addVersion,
    deleteItem,
    emptyTrash,
    bulk,
    listCollections,
    createCollection,
    updateCollection,
    deleteCollection,
    setMembership,
    moveItem,
    listTags,
    linkItems,
    unlinkItems,
    suggestRelated,
    listViews,
    saveView,
    deleteView,
    recall,
    evidenceById,
    hostPreferences,
    stats,
    importLegacy,
    legacyView,
    exportItems,
    exportPreview,
    importExport,
    clearAll,
    rebuildIndex,
  }
}


/** Readable Markdown export with the chosen provenance. */
export function renderLibraryMarkdown(items: LibraryItemDetail[], include: { provenance?: boolean; excerpts?: boolean; notes?: boolean } = {}): string {
  const options = { provenance: true, excerpts: true, notes: true, ...include }
  const date = (value: number | null) => value ? new Date(value).toISOString().slice(0, 10) : 'unknown'
  const blocks = items.map((item) => {
    const lines: string[] = [`## ${item.title}`, '']
    const status = item.answerStatus === 'failed_draft'
      ? 'failed draft (not verified)'
      : item.answerStatus === 'legacy' ? 'saved before v1.2 (grounding not recorded)' : item.answerStatus
    lines.push(`- Question: ${item.question || '—'}`)
    lines.push(`- Saved: ${date(item.capturedAt)} · ${item.kind} · ${status}`)
    if (item.collections.length) lines.push(`- Collections: ${item.collections.map((collection) => collection.name).join(', ')}`)
    if (item.tags.length) lines.push(`- Tags: ${item.tags.map((tag) => `#${tag}`).join(' ')}`)
    lines.push('')
    if (item.body.markdown.trim()) {
      const body = options.provenance ? item.body.markdown : rewriteCitations(item.body.markdown, () => false)
      lines.push(body.trim(), '')
    }
    if (options.notes && item.note.trim()) lines.push('### Note', '', item.note.trim(), '')
    if (options.provenance && item.evidence.length > 0) {
      lines.push('### Sources', '')
      for (const evidence of item.evidence) {
        const label = evidence.label ? `[${evidence.label}] ` : ''
        const location = evidence.url ?? (evidence.filePath ? `${evidence.filePath}${evidence.startLine ? ` (lines ${evidence.startLine}–${evidence.endLine ?? evidence.startLine})` : ''}` : '')
        const dated = evidence.publishedDate ? ` · published ${evidence.publishedDate.slice(0, 10)}` : ''
        const retrieved = evidence.retrievedAt ? ` · retrieved ${date(evidence.retrievedAt)}` : ''
        lines.push(`- ${label}${evidence.title} — ${location}${dated}${retrieved}${evidence.retainExcerpt ? '' : ' · text not saved'}`)
        if (options.excerpts && evidence.excerpt) lines.push(...evidence.excerpt.split('\n').slice(0, 12).map((line) => `  > ${line}`))
      }
      lines.push('')
    }
    if (item.omissions.length) {
      lines.push('<details><summary>Not retained</summary>', '', ...item.omissions.map((omission) => `- ${omission.field}: ${omission.reason}`), '', '</details>', '')
    }
    return lines.join('\n')
  })
  return `# KeepIndex export\n\nExported ${new Date().toISOString()} · ${items.length} item${items.length === 1 ? '' : 's'}.\n\n${blocks.join('\n---\n\n')}`
}
