import type { Hono } from 'hono'
import { realpath } from 'node:fs/promises'
import { redactDiagnostics } from './retention'
import type { QueryRecord } from './database'
import {
  LibraryConflictError,
  LibraryNotFoundError,
  LibraryValidationError,
  renderLibraryMarkdown,
  validateLibraryImport,
  type LibraryListQuery,
  type LibraryService,
  type LibraryStatus,
} from './library'
import {
  planSave,
  resolveComponents,
  type AnswerStatus,
  type SaveCapture,
  type SaveComponents,
  type SaveKind,
  type SavePreset,
} from '../shared/library-policy'

export type LocalExcerptState =
  | { state: 'unchanged' | 'changed'; currentText: string; modifiedAt: number | null }
  | { state: 'missing' | 'unauthorized' | 'unavailable'; reason: string; movedTo?: string[] }

export type LibraryRouteDeps = {
  library: LibraryService
  getQueryRecord: (requestId: string) => Promise<QueryRecord | null>
  isAllowedLocalPath: (path: string) => boolean
  readLocalExcerpt: (input: { filePath: string; startLine: number | null; endLine: number | null; savedText: string | null; contentHash: string | null }) => Promise<LocalExcerptState>
  onLibraryChanged: () => void
}

const PRESETS = new Set<SavePreset>(['complete', 'selection', 'prose', 'links', 'local-pointers', 'evidence', 'trail', 'custom'])
const KINDS = new Set<SaveKind>(['answer', 'research', 'search', 'passage', 'source', 'sources', 'note'])
const STATUSES = new Set<LibraryStatus>(['active', 'archived', 'trashed'])

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function num(value: unknown): number | undefined {
  const parsed = Number(value)
  return value != null && value !== '' && Number.isFinite(parsed) ? parsed : undefined
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Captures come from the browser, so every field is re-validated here: URLs
 * must be http(s), local paths must sit inside the allowed roots, and all
 * text is bounded. The policy plan is recomputed from this sanitized input.
 */
export function sanitizeCapture(raw: unknown, isAllowedLocalPath: (path: string) => boolean): SaveCapture {
  const record = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const sources = record.sources && typeof record.sources === 'object' ? record.sources as Record<string, unknown> : {}
  const web = (Array.isArray(sources.web) ? sources.web : []).slice(0, 60).flatMap((source) => {
    if (!source || typeof source !== 'object') return []
    const item = source as Record<string, unknown>
    const url = str(item.url, 3000).trim()
    if (!isHttpUrl(url)) return []
    return [{
      title: str(item.title, 500) || url,
      url,
      snippet: str(item.snippet, 8000),
      publishedDate: str(item.publishedDate, 100) || undefined,
      engines: Array.isArray(item.engines) ? item.engines.filter((value): value is string => typeof value === 'string').map((value) => value.slice(0, 40)).slice(0, 12) : undefined,
      sourceType: item.sourceType === 'history' || item.kind === 'history' ? 'history' as const : 'web' as const,
      browser: str(item.browser, 60) || undefined,
      visitCount: num(item.visitCount),
      lastVisitedAt: num(item.lastVisitedAt),
      evidenceKind: item.evidenceKind === 'fetched' ? 'fetched' as const : 'snippet' as const,
      retrievedAt: num(item.retrievedAt),
      snapshotText: item.evidenceKind === 'fetched' ? str(item.snapshotText, 200_000) || undefined : undefined,
    }]
  })
  const local = (Array.isArray(sources.local) ? sources.local : []).slice(0, 60).flatMap((source) => {
    if (!source || typeof source !== 'object') return []
    const item = source as Record<string, unknown>
    const filePath = str(item.filePath, 4000)
    if (!filePath || !isAllowedLocalPath(filePath)) return []
    return [{
      filePath,
      fileName: str(item.fileName, 500) || filePath.split('/').pop() || filePath,
      content: str(item.content, 8000),
      startLine: num(item.startLine),
      endLine: num(item.endLine),
      resourceId: str(item.resourceId, 120) || undefined,
      resourceLabel: str(item.resourceLabel, 100) || undefined,
      indexedAt: num(item.indexedAt),
      modifiedAt: num(item.modifiedAt),
      sourceKind: str(item.sourceKind, 20) || undefined,
      extension: str(item.extension, 30) || undefined,
    }]
  })
  const saved = (Array.isArray(sources.saved) ? sources.saved : []).slice(0, 20).flatMap((source) => {
    if (!source || typeof source !== 'object') return []
    const item = source as Record<string, unknown>
    const itemId = str(item.itemId, 120)
    const type = item.type === 'saved-note' || item.type === 'saved-answer' ? item.type : 'saved-excerpt'
    return itemId ? [{ itemId, type: type as 'saved-excerpt' | 'saved-note' | 'saved-answer', title: str(item.title, 300), excerpt: str(item.excerpt, 2000), evidenceId: str(item.evidenceId, 64) || undefined }] : []
  })
  const selection = record.selection && typeof record.selection === 'object' ? record.selection as Record<string, unknown> : null
  const trail = record.trail && typeof record.trail === 'object' ? record.trail as SaveCapture['trail'] : undefined
  const runtime = record.runtime && typeof record.runtime === 'object' ? record.runtime as Record<string, unknown> : null
  const scope = record.scope && typeof record.scope === 'object' ? record.scope as Record<string, unknown> : null
  const answerStatus = record.answerStatus === 'accepted' || record.answerStatus === 'extractive' || record.answerStatus === 'failed_draft' ? record.answerStatus : 'unverified'
  return {
    question: str(record.question, 2000).trim(),
    mode: record.mode === 'research' || record.mode === 'search' || record.mode === 'chat' ? record.mode : 'ai',
    requestId: str(record.requestId, 120) || undefined,
    answerMarkdown: str(record.answerMarkdown, 300_000),
    selection: selection ? {
      markdown: str(selection.markdown, 100_000),
      text: str(selection.text, 20_000),
      partial: selection.partial === true,
      blockCount: Math.max(0, Math.trunc(num(selection.blockCount) ?? 0)),
    } : undefined,
    answerStatus,
    quality: record.quality && typeof record.quality === 'object'
      ? {
          status: str((record.quality as Record<string, unknown>).status, 20) || undefined,
          citationCoveragePct: num((record.quality as Record<string, unknown>).citationCoveragePct),
          note: str((record.quality as Record<string, unknown>).note, 300) || undefined,
        }
      : null,
    sources: { web, local, saved },
    selectedSourceKeys: Array.isArray(record.selectedSourceKeys)
      ? record.selectedSourceKeys.filter((value): value is string => typeof value === 'string').map((value) => value.slice(0, 4200)).slice(0, 60)
      : undefined,
    trail,
    runtime: runtime ? {
      model: str(runtime.model, 200) || null,
      connectionName: str(runtime.connectionName, 120) || undefined,
      connectionScope: runtime.connectionScope === 'remote' ? 'remote' : runtime.connectionScope === 'local' ? 'local' : undefined,
      endToEndMs: num(runtime.endToEndMs) ?? null,
      timeToFirstTokenMs: num(runtime.timeToFirstTokenMs) ?? null,
      outputTokens: num(runtime.outputTokens) ?? null,
    } : undefined,
    scope: scope ? {
      target: str(scope.target, 20) || undefined,
      focus: str(scope.focus, 40) || undefined,
      library: str(scope.library, 20) || undefined,
      collectionIds: Array.isArray(scope.collectionIds) ? scope.collectionIds.filter((value): value is string => typeof value === 'string').slice(0, 20) : undefined,
    } : undefined,
    capturedAt: num(record.capturedAt) ?? Date.now(),
  }
}

function parseListQuery(query: (name: string) => string | undefined): LibraryListQuery {
  const status = query('status')
  const kind = query('kind')
  const sourceType = query('sourceType')
  const sort = query('sort')
  return {
    q: query('q')?.slice(0, 500) || undefined,
    collectionId: query('collection') || undefined,
    tag: query('tag') || undefined,
    kind: kind && KINDS.has(kind as SaveKind) ? kind as SaveKind : undefined,
    sourceType: sourceType === 'web' || sourceType === 'history' || sourceType === 'local' ? sourceType : undefined,
    status: status === 'all' ? 'all' : status && STATUSES.has(status as LibraryStatus) ? status as LibraryStatus : 'active',
    pinned: query('pinned') === 'true' ? true : query('pinned') === 'false' ? false : undefined,
    answerStatus: (['accepted', 'extractive', 'unverified', 'failed_draft', 'legacy', 'none'] as const).find((value) => value === query('answerStatus')),
    from: num(query('from')),
    to: num(query('to')),
    sort: sort === 'created' || sort === 'title' ? sort : 'updated',
    limit: num(query('limit')),
    cursor: query('cursor') || undefined,
  }
}

/**
 * Answer status comes from the durable query record when one exists, never
 * only from the browser. A draft the server rejected cannot be relabelled as
 * accepted by a client.
 */
async function verifyAnswerStatus(
  capture: SaveCapture,
  getQueryRecord: LibraryRouteDeps['getQueryRecord']
): Promise<{ status: AnswerStatus | undefined; record: QueryRecord | null; source: 'query-record' | 'client' }> {
  if (!capture.requestId) return { status: capture.answerStatus === 'accepted' || capture.answerStatus === 'extractive' ? 'unverified' : capture.answerStatus, record: null, source: 'client' }
  const record = await getQueryRecord(capture.requestId).catch(() => null)
  if (!record) return { status: capture.answerStatus, record: null, source: 'client' }
  if (record.outcome === 'succeeded') {
    const mode = (record.grounding as { answerMode?: string } | null)?.answerMode
    return { status: mode === 'extractive' ? 'extractive' : capture.mode === 'search' ? 'none' : 'accepted', record, source: 'query-record' }
  }
  if (record.outcome === 'running') return { status: 'unverified', record, source: 'query-record' }
  return { status: 'failed_draft', record, source: 'query-record' }
}

function errorResponse(error: unknown): { status: 400 | 404 | 409 | 500; body: Record<string, unknown> } {
  if (error instanceof LibraryConflictError) return { status: 409, body: { error: error.message, current: error.current } }
  if (error instanceof LibraryNotFoundError) return { status: 404, body: { error: error.message } }
  if (error instanceof LibraryValidationError) return { status: 400, body: { error: error.message } }
  console.error('[keepindex-library]', error)
  return { status: 500, body: { error: 'Collections storage failed. Nothing was changed.' } }
}

export function registerLibraryRoutes(app: Hono, deps: LibraryRouteDeps): void {
  const { library } = deps
  const handle = async <T>(operation: () => Promise<T>, respond: (value: T) => Response, changed = false): Promise<Response> => {
    try {
      const value = await operation()
      if (changed) deps.onLibraryChanged()
      return respond(value)
    } catch (error) {
      const { status, body } = errorResponse(error)
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    }
  }

  app.get('/api/library/items', (c) => handle(() => library.listItems(parseListQuery((name) => c.req.query(name))), (value) => c.json(value)))

  app.get('/api/library/items/:id', (c) => handle(() => library.getItem(c.req.param('id')), (item) => item ? c.json({ item }) : c.json({ error: 'Saved item not found' }, 404)))

  app.post('/api/library/preview', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const preset = PRESETS.has(body.preset as SavePreset) ? body.preset as SavePreset : 'complete'
    const kind = KINDS.has(body.kind as SaveKind) ? body.kind as SaveKind : undefined
    const capture = sanitizeCapture(body.capture, deps.isAllowedLocalPath)
    const plan = planSave(capture, preset, body.components as Partial<SaveComponents> | undefined, kind)
    return c.json({ plan: { ...plan, evidence: plan.evidence.map(({ excerpt: _excerpt, snapshot: _snapshot, ...rest }) => rest) } })
  })

  app.post('/api/library/items', async (c) => {
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    if (!body) return c.json({ error: 'invalid JSON body' }, 400)
    const preset = PRESETS.has(body.preset as SavePreset) ? body.preset as SavePreset : 'complete'
    const kind = KINDS.has(body.kind as SaveKind) ? body.kind as SaveKind : undefined
    const capture = sanitizeCapture(body.capture, deps.isAllowedLocalPath)
    if (!capture.question && kind !== 'note') return c.json({ error: 'The saved question is required' }, 400)
    const components = resolveComponents(preset, body.components as Partial<SaveComponents> | undefined)
    const verified = await verifyAnswerStatus(capture, deps.getQueryRecord)
    // Retaining a withheld draft is an explicit, labelled action: the body
    // comes from the server's own record, and it never becomes authority.
    if (capture.answerStatus === 'failed_draft' && verified.record && !capture.answerMarkdown) {
      capture.answerMarkdown = verified.record.answerText
    }
    const ledgerExtra: Record<string, unknown> = { statusSource: verified.source }
    if (components.trail && verified.record) {
      const diagnostics = verified.record.retrievalDiagnostics
      ledgerExtra.retrieval = diagnostics ? {
        strategy: diagnostics.strategy,
        web: diagnostics.web,
        local: diagnostics.local,
        liveEngines: diagnostics.liveEngines,
        failedEngines: diagnostics.failedEngines,
        fallbackReason: diagnostics.fallbackReason,
      } : null
      if (!capture.trail?.phases?.length) {
        ledgerExtra.recordedPhases = verified.record.executionTrace.map((phase) => ({
          phase: phase.name, status: phase.status, durationMs: phase.durationMs, elapsedMs: phase.startedOffsetMs + phase.durationMs,
        }))
      }
      ledgerExtra.outcome = verified.record.outcome
    }
    return handle(() => library.saveItem({
      clientRequestId: str(body.clientRequestId, 120) || undefined,
      kind,
      preset,
      components: body.components as Partial<SaveComponents> | undefined,
      capture,
      title: str(body.title, 300) || undefined,
      note: str(body.note, 20_000) || undefined,
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : undefined,
      collectionIds: Array.isArray(body.collectionIds) ? body.collectionIds.filter((id): id is string => typeof id === 'string').slice(0, 20) : undefined,
      newCollectionName: str(body.newCollectionName, 80) || undefined,
      pinned: body.pinned === true,
      allowDuplicate: body.allowDuplicate === true,
    }, { answerStatus: verified.status, ledgerExtra }), (result) => c.json({
      item: result.item,
      idempotent: result.idempotent,
      duplicate: result.duplicate,
      effects: result.plan.effects,
      omissions: result.plan.omissions,
    }, result.idempotent || result.duplicate ? 200 : 201), true)
  })

  app.post('/api/library/notes', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const title = str(body.title, 300).trim()
    if (!title) return c.json({ error: 'Title required' }, 400)
    return handle(() => library.createNote({
      title,
      note: str(body.note, 20_000),
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : undefined,
      collectionIds: Array.isArray(body.collectionIds) ? body.collectionIds.filter((id): id is string => typeof id === 'string') : undefined,
      clientRequestId: str(body.clientRequestId, 120) || undefined,
    }), (item) => c.json({ item }, 201), true)
  })

  app.patch('/api/library/items/:id', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    return handle(() => library.updateItem(c.req.param('id'), {
      expectedRevision: num(body.expectedRevision),
      title: typeof body.title === 'string' ? body.title : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
      pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : undefined,
      status: STATUSES.has(body.status as LibraryStatus) ? body.status as LibraryStatus : undefined,
    }), (item) => c.json({ item }), true)
  })

  app.delete('/api/library/items/:id', (c) => handle(
    () => library.deleteItem(c.req.param('id'), c.req.query('permanent') === 'true'),
    (result) => result.deleted ? c.json(result) : c.json({ error: 'Saved item not found' }, 404),
    true
  ))

  app.get('/api/library/items/:id/versions/:version', (c) => handle(
    () => library.getVersion(c.req.param('id'), Number(c.req.param('version'))),
    (version) => version ? c.json({ version }) : c.json({ error: 'Version not found' }, 404)
  ))

  app.post('/api/library/items/:id/versions', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const capture = body.capture ? sanitizeCapture(body.capture, deps.isAllowedLocalPath) : undefined
    if (capture) {
      const verified = await verifyAnswerStatus(capture, deps.getQueryRecord)
      capture.answerStatus = verified.status === 'accepted' || verified.status === 'extractive' || verified.status === 'failed_draft' ? verified.status : 'unverified'
    }
    return handle(() => library.addVersion(c.req.param('id'), {
      expectedRevision: num(body.expectedRevision),
      markdown: typeof body.markdown === 'string' ? body.markdown : undefined,
      capture,
      preset: PRESETS.has(body.preset as SavePreset) ? body.preset as SavePreset : undefined,
      components: body.components as Partial<SaveComponents> | undefined,
    }), (item) => c.json({ item }), true)
  })

  app.post('/api/library/items/:id/collections', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const collectionId = str(body.collectionId, 120)
    if (!collectionId) return c.json({ error: 'collectionId required' }, 400)
    return handle(() => library.setMembership(c.req.param('id'), collectionId, body.member !== false), (item) => c.json({ item }), true)
  })

  app.post('/api/library/items/:id/move', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const to = str(body.to, 120)
    if (!to) return c.json({ error: 'Destination collection required' }, 400)
    return handle(() => library.moveItem(c.req.param('id'), str(body.from, 120) || null, to), (item) => c.json({ item }), true)
  })

  app.post('/api/library/items/:id/links', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const to = str(body.toItemId, 120)
    if (!to) return c.json({ error: 'toItemId required' }, 400)
    return handle(() => library.linkItems(c.req.param('id'), to, str(body.relation, 40) || 'related'), (item) => c.json({ item }), true)
  })

  app.delete('/api/library/items/:id/links/:other', (c) => handle(
    () => library.unlinkItems(c.req.param('id'), c.req.param('other')),
    (item) => c.json({ item }),
    true
  ))

  app.get('/api/library/items/:id/related', (c) => handle(() => library.suggestRelated(c.req.param('id')), (suggestions) => c.json({ suggestions })))

  app.get('/api/library/evidence/:id', (c) => handle(() => library.evidenceById(c.req.param('id')), (evidence) => evidence ? c.json({ evidence }) : c.json({ error: 'Evidence not found' }, 404)))

  /**
   * Compares a saved local passage with the file as it is now. Reading a
   * still-authorized local file is a new retrieval, so it goes through the
   * same path checks as file preview. Web sources are not fetched here.
   */
  app.get('/api/library/evidence/:id/current', async (c) => {
    const evidence = await library.evidenceById(c.req.param('id')).catch(() => null)
    if (!evidence) return c.json({ error: 'Evidence not found' }, 404)
    if (evidence.kind !== 'local' || !evidence.filePath) {
      return c.json({ state: 'not-checked', reason: 'Checking a web page contacts that site. Open the link to see the current page.' })
    }
    const unauthorized = () => c.json({ state: 'unauthorized', reason: 'This file is outside the folders KeepIndex may read.' })
    if (!deps.isAllowedLocalPath(evidence.filePath)) return unauthorized()
    const canonicalPath = await realpath(evidence.filePath).catch(() => null)
    if (canonicalPath && !deps.isAllowedLocalPath(canonicalPath)) return unauthorized()
    // The reader also checks membership in a currently connected resource.
    const state = await deps.readLocalExcerpt({
      filePath: canonicalPath ?? evidence.filePath,
      startLine: evidence.startLine,
      endLine: evidence.endLine,
      savedText: evidence.excerpt,
      contentHash: evidence.contentHash,
    }).catch((): LocalExcerptState => ({ state: 'unavailable', reason: 'The current file could not be read.' }))
    return c.json(state)
  })

  app.post('/api/library/bulk', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : []
    const actions = ['archive', 'restore', 'trash', 'delete', 'pin', 'unpin', 'tag', 'untag', 'add-to-collection', 'remove-from-collection'] as const
    const action = actions.find((value) => value === body.action)
    if (!action || ids.length === 0) return c.json({ error: 'ids and a supported action are required' }, 400)
    return handle(() => library.bulk({ ids, action, tag: str(body.tag, 48) || undefined, collectionId: str(body.collectionId, 120) || undefined }), (result) => c.json(result), true)
  })

  app.post('/api/library/trash/empty', (c) => handle(() => library.emptyTrash(), (result) => c.json(result), true))

  app.get('/api/library/collections', (c) => handle(() => library.listCollections(), (collections) => c.json({ collections })))

  app.post('/api/library/collections', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    return handle(() => library.createCollection({ name: str(body.name, 80), description: str(body.description, 500), color: str(body.color, 20) || null }), (collection) => c.json({ collection }, 201), true)
  })

  app.patch('/api/library/collections/:id', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    return handle(() => library.updateCollection(c.req.param('id'), {
      name: typeof body.name === 'string' ? body.name : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      color: body.color === null ? null : typeof body.color === 'string' ? body.color.slice(0, 20) : undefined,
      expectedRevision: num(body.expectedRevision),
    }), (collection) => c.json({ collection }), true)
  })

  app.delete('/api/library/collections/:id', (c) => handle(() => library.deleteCollection(c.req.param('id')), (result) => c.json(result), true))

  app.get('/api/library/tags', (c) => handle(() => library.listTags(), (tags) => c.json({ tags })))

  app.get('/api/library/views', (c) => handle(() => library.listViews(), (views) => c.json({ views })))

  app.post('/api/library/views', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const filter = body.filter && typeof body.filter === 'object' ? body.filter as Record<string, string | undefined> : {}
    return handle(() => library.saveView({ name: str(body.name, 80), filter: parseListQuery((name) => typeof filter[name] === 'string' || typeof filter[name] === 'number' || typeof filter[name] === 'boolean' ? String(filter[name]) : undefined) }), (view) => c.json({ view }, 201))
  })

  app.delete('/api/library/views/:id', (c) => handle(() => library.deleteView(c.req.param('id')), (deleted) => c.json({ deleted })))

  app.get('/api/library/stats', (c) => handle(() => library.stats(), (stats) => c.json({ stats })))

  app.post('/api/library/recall', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const query = str(body.query, 1000)
    if (!query.trim()) return c.json({ error: 'query required' }, 400)
    return handle(() => library.recall(query, {
      collectionIds: Array.isArray(body.collectionIds) ? body.collectionIds.filter((id): id is string => typeof id === 'string') : undefined,
      includeArchived: body.includeArchived === true,
    }), (candidates) => c.json({ candidates }))
  })

  const exportOptions = (query: (name: string) => string | undefined) => ({
    ids: query('ids')?.split(',').map((id) => id.trim()).filter(Boolean).slice(0, 5000),
    collectionId: query('collection') || undefined,
    includeTrashed: query('includeTrashed') === 'true',
    include: {
      provenance: query('provenance') !== 'false',
      excerpts: query('excerpts') !== 'false',
      notes: query('notes') !== 'false',
      trail: query('trail') !== 'false',
      localPaths: query('localPaths') !== 'false',
      runtime: query('runtime') !== 'false',
    },
  })

  app.get('/api/library/export/preview', (c) => handle(() => library.exportPreview(exportOptions((name) => c.req.query(name))), (preview) => c.json({ preview })))

  app.get('/api/library/export', async (c) => {
    const options = exportOptions((name) => c.req.query(name))
    const format = c.req.query('format') === 'markdown' ? 'markdown' : 'json'
    return handle(() => library.exportItems(options), ({ items, collections }) => {
      // Imported ledgers are untrusted, including nested diagnostic details.
      const sanitized = redactDiagnostics({ items, collections }) as { items: typeof items; collections: typeof collections }
      items = sanitized.items.map((item) => ({
        ...item,
        runtime: options.include.runtime && options.include.trail ? item.runtime : {},
      }))
      collections = sanitized.collections
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      if (format === 'markdown') {
        return new Response(renderLibraryMarkdown(items, options.include), {
          headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="keepindex-collections-${stamp}.md"`,
          },
        })
      }
      return new Response(JSON.stringify({
        schema: 'keepindex-library',
        version: 1,
        exportedAt: new Date().toISOString(),
        include: options.include,
        collections,
        items,
      }, null, 2), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="keepindex-collections-${stamp}.json"`,
        },
      })
    })
  })

  app.post('/api/library/import', async (c) => {
    const body = await c.req.json().catch(() => null)
    return handle(() => library.importExport(body), (result) => c.json(result), true)
  })

  app.post('/api/library/import-legacy', async (c) => {
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    return handle(() => {
      validateLibraryImport(body)
      if (!body || !Array.isArray(body.items)) throw new LibraryValidationError('Import items must be an array')
      return library.importLegacy(body.items, body.origin === 'legacy-server' ? 'legacy-server' : 'legacy-browser')
    }, (result) => c.json(result), true)
  })

  app.post('/api/library/reindex', (c) => handle(() => library.rebuildIndex(), (items) => c.json({ reindexed: items })))

  /** Factory reset only. Requires an explicit confirmation token. */
  app.delete('/api/library', (c) => {
    if (c.req.query('confirm') !== 'permanent') return c.json({ error: 'Add ?confirm=permanent to delete every saved item.' }, 428)
    return handle(() => library.clearAll(), () => c.json({ cleared: true }), true)
  })

  // v1.1 compatibility. A tab still running the old client keeps working:
  // its saves are converted idempotently, and its "remove" and "clear all"
  // move items to the trash instead of destroying them.
  app.get('/api/collections', (c) => handle(() => library.legacyView(), (items) => c.json({ items })))
  app.post('/api/collections', async (c) => {
    const body = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object') return c.json({ error: 'id, query, and answer required' }, 400)
    const record = body as Record<string, unknown>
    if (!record.id || typeof record.query !== 'string' || !record.query.trim() || typeof record.answer !== 'string') {
      return c.json({ error: 'id, query, and answer required' }, 400)
    }
    if (record.mode !== 'ai' && record.mode !== 'search' && record.mode !== 'research') return c.json({ error: 'invalid collection mode' }, 400)
    return handle(() => library.importLegacy([body], 'legacy-browser'), (result) => c.json({ saved: result.invalid === 0, ...result }), true)
  })
  app.delete('/api/collections/:id', (c) => handle(async () => {
    const item = await library.getItem(c.req.param('id'))
    if (item && item.status !== 'trashed') await library.updateItem(item.id, { status: 'trashed' })
    return { deleted: Boolean(item), trashed: Boolean(item) }
  }, (result) => c.json(result), true))
  app.delete('/api/collections', (c) => handle(async () => {
    let trashed = 0
    // Trashed items leave the active set, so the first page is re-read each round.
    for (let round = 0; round < 200; round++) {
      const page = await library.listItems({ status: 'active', limit: 100 })
      if (page.items.length === 0) break
      trashed += (await library.bulk({ ids: page.items.map((item) => item.id), action: 'trash' })).affected
    }
    return { cleared: true, trashed }
  }, (result) => c.json(result), true))
}
