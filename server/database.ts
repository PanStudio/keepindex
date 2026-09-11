import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { readKeepIndexEnvironment, type Environment } from './environment'
import { canonicalizeUrl, tokenizeQuery } from './retrieval'
import { redactDiagnostics } from './retention'

export type KnowledgeChunkMetadata = {
  extension?: string
  sourceKind?: 'note' | 'document' | 'code' | 'file'
  mimeType?: string
  extractor?: 'text' | 'pdftotext' | 'pandoc' | 'metadata'
  metadataOnly?: boolean
  aliases?: string[]
  tags?: string[]
  outgoingLinks?: string[]
  modifiedAt?: number
}

export type PersistedKnowledgeChunk = {
  id: string
  filePath: string
  fileName: string
  content: string
  startLine: number
  endLine: number
  metadata?: KnowledgeChunkMetadata
}

export type PersistedKnowledgeResource = {
  id: string
  path: string
  label: string
  kind?: 'obsidian' | 'folder'
  excludedPatterns?: string[]
  indexedAt: number
  latestModifiedAt: number
  fileCount: number
  chunkCount: number
  indexedBytes: number
  noteCount?: number
  documentCount?: number
  codeFileCount?: number
  metadataFileCount?: number
  formatCounts?: Record<string, number>
  capped: boolean
  skippedLargeFiles: number
  skippedSensitiveFiles: number
  skippedUnreadableFiles: number
  /** Outcome of the most recent refresh; an interrupted walk keeps committed batches. */
  lastRefresh?: {
    status: 'running' | 'complete' | 'interrupted' | 'failed'
    startedAt: number
    finishedAt: number | null
    changedFiles: number
    unchangedFiles: number
    removedFiles: number
    failedFiles: number
    durationMs: number | null
    error?: string
  }
}

export type BrowserHistoryEntry = {
  sourceKey: string
  browser: string
  profile: string
  url: string
  title: string
  visitCount: number
  typedCount: number
  lastVisitedAt: number
}

export type BrowserHistorySearchResult = BrowserHistoryEntry & {
  score: number
}

export type PersistedCollection = {
  id: string
  query: string
  answer: string
  sources: unknown[]
  localSources?: unknown[]
  researchPlan?: string[]
  mode: 'ai' | 'search' | 'research'
  createdAt: number
}

export type SharedSession = {
  lastQuery: string
  lastMode: 'search' | 'ai' | 'chat' | 'research'
  lastFocusMode: string
  lastAnswer: string
  lastSources: unknown[]
  lastLocalSources: unknown[]
}

export type SharedSessionRecord = {
  session: SharedSession | null
  revision: number
  updatedAt: number | null
  deleted: boolean
}

export type SharedSessionMutationResult =
  | { ok: true; record: SharedSessionRecord }
  | { ok: false; conflict: true; record: SharedSessionRecord }

export type TelemetryEvent = {
  kind: 'search' | 'ask' | 'chat' | 'research' | 'knowledge_query'
  requestId?: string
  query: string
  focus?: string
  resultCount?: number
  sourceCount?: number
  latencyMs: number
  success: boolean
  error?: string
  metadata?: Record<string, unknown>
}

export type QueryRecordMode = 'search' | 'ai' | 'chat' | 'research'
export type QueryRecordOutcome =
  | 'running'
  | 'succeeded'
  | 'no_evidence'
  | 'failed'
  | 'aborted'
  | 'interrupted'

export type QuerySourcePack = {
  web: unknown[]
  local: unknown[]
  /** References to saved items used as evidence; their text stays in Collections. */
  saved?: unknown[]
}

export type QueryTokenMetrics = {
  promptTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  tokenCountsEstimated: boolean | null
}

export type QueryTimings = {
  generationMs: number | null
  timeToFirstTokenMs: number | null
  tokensPerSecond: number | null
  endToEndMs: number | null
}

/**
 * One measured phase in a query execution. Offsets make concurrent phases
 * visible instead of implying that every duration is additive.
 */
export type QueryExecutionPhase = {
  name: string
  startedOffsetMs: number
  durationMs: number
  status: 'ok' | 'error' | 'aborted' | 'skipped'
  detail: Record<string, string | number | boolean | null>
}

export type RetrievalOutcomeState =
  | 'ok'
  | 'no-results'
  | 'partial'
  | 'rate-limited'
  | 'unreachable'
  | 'timeout'
  | 'error'
  | 'skipped'

export type RetrievalSourceOutcome = {
  provider: string
  state: RetrievalOutcomeState
  attempted: boolean
  rawCandidateCount: number
  usableCandidateCount: number
  selectedCount: number
  latencyMs: number | null
  detail: string | null
}

/**
 * Query-level provenance for the retrieval path. Candidate and selection
 * counts are kept separate so a healthy provider cannot be mistaken for a
 * source that contributed evidence to the final prompt.
 */
export type QueryRetrievalDiagnostics = {
  strategy: string
  web: RetrievalSourceOutcome
  local: RetrievalSourceOutcome
  liveEngines: string[]
  failedEngines: Array<{ engine: string; reason: string }>
  engineCoveragePct: number | null
  fallbackAttempted: boolean
  fallbackReason: string | null
}

export type QueryRecord = {
  requestId: string
  endpoint: string
  query: string
  mode: QueryRecordMode
  focus: string
  requestedModel: string | null
  actualModel: string | null
  answerText: string
  sourcePack: QuerySourcePack
  citationIds: string[]
  grounding: unknown | null
  metrics: QueryTokenMetrics
  timings: QueryTimings
  executionTrace: QueryExecutionPhase[]
  retrievalDiagnostics: QueryRetrievalDiagnostics | null
  sourceCount: number
  candidateSourceCount: number | null
  degraded: boolean
  outcome: QueryRecordOutcome
  error: string | null
  startedAt: number
  completedAt: number | null
  updatedAt: number
}

export type QueryRecordSummary = Omit<
  QueryRecord,
  'answerText' | 'sourcePack' | 'citationIds' | 'grounding'
>

export type BeginQueryRecordInput = {
  requestId?: string
  endpoint?: string
  query: string
  mode: QueryRecordMode
  focus?: string
  requestedModel?: string | null
  startedAt?: number
}

export type CompleteQueryRecordInput = {
  outcome: Exclude<QueryRecordOutcome, 'running'>
  actualModel?: string | null
  answerText?: string
  sourcePack?: QuerySourcePack
  citationIds?: string[]
  grounding?: unknown | null
  metrics?: Partial<QueryTokenMetrics> | null
  timings?: Partial<QueryTimings> | null
  executionTrace?: QueryExecutionPhase[]
  retrievalDiagnostics?: QueryRetrievalDiagnostics | null
  sourceCount?: number
  candidateSourceCount?: number | null
  degraded?: boolean
  error?: string | null
  completedAt?: number
}

export type QueryRecordListOptions = {
  limit?: number
  before?: number
  mode?: QueryRecordMode
}

export type DatabaseIntegrityDiagnostics = {
  kind: 'quick' | 'full'
  status: 'ok' | 'failed' | 'unknown'
  messages: string[]
  checkedAt: number | null
  durationMs: number | null
}

export type DatabaseCheckpointDiagnostics = {
  mode: 'PASSIVE' | 'RESTART' | 'TRUNCATE'
  busy: number
  logFrames: number
  checkpointedFrames: number
  checkedAt: number
}

export type DatabaseDiagnostics = {
  path: string
  reachable: boolean
  lastPingAt: number | null
  schemaVersion: number
  expectedSchemaVersion: number
  journalMode: string
  walAutoCheckpointPages: number
  journalSizeLimitBytes: number
  integrity: DatabaseIntegrityDiagnostics
  checkpoint: DatabaseCheckpointDiagnostics | null
  maintenance: {
    lastRunAt: number | null
    lastOptimizeAt: number | null
    deletedTelemetryRows: number
    deletedQueryRows: number
    deletedHistoryRows: number
  }
}

export type DatabaseRetentionOptions = {
  telemetryMaxRows?: number
  telemetryMaxAgeMs?: number | null
  queryRecordMaxRows?: number
  queryRecordMaxAgeMs?: number | null
  searchHistoryMaxRows?: number
  maxDeleteRowsPerTable?: number
}

export type DatabaseServiceOptions = {
  path?: string
  now?: () => number
  walAutoCheckpointPages?: number
  journalSizeLimitBytes?: number
  retention?: DatabaseRetentionOptions
}

export type DatabaseMaintenanceOptions = {
  integrityCheck?: 'none' | 'quick' | 'full'
  checkpointMode?: 'PASSIVE' | 'RESTART' | 'TRUNCATE'
  optimize?: boolean
}

export type SqlValue = string | number | bigint | null | Uint8Array

export type SqliteRunResult = {
  changes?: number | bigint
  lastInsertRowid?: number | bigint
}

export type SqliteStatement = {
  run: (...values: SqlValue[]) => SqliteRunResult | unknown
  all: (...values: SqlValue[]) => unknown[]
  get: (...values: SqlValue[]) => unknown
}

export type SqliteDatabase = {
  exec: (sql: string) => unknown
  prepare?: (sql: string) => SqliteStatement
  query?: (sql: string) => SqliteStatement
  close?: () => unknown
}

export type Row = Record<string, unknown>

export type ResolveDatabasePathOptions = {
  environment?: Environment
  projectRoot?: string
}

/**
 * Resolves the production database path. A configured path wins; otherwise an
 * existing or fresh installation uses the canonical KeepIndex filename.
 */
export function resolveDatabasePath(options: ResolveDatabasePathOptions = {}): string {
  const environment = options.environment ?? process.env
  const configuredPath = readKeepIndexEnvironment('DB_PATH', environment)
  if (configuredPath) return configuredPath

  const projectRoot = options.projectRoot ?? process.cwd()
  return resolve(projectRoot, 'server', 'keepindex.sqlite')
}

// Unit tests use an isolated in-memory default. Explicit database variables
// still take precedence so configuration behavior can be exercised directly.
const CONFIGURED_DATABASE_PATH = readKeepIndexEnvironment('DB_PATH')
const DEFAULT_DATABASE_PATH = CONFIGURED_DATABASE_PATH
  ?? (process.env.NODE_ENV === 'test' ? ':memory:' : resolveDatabasePath())
const DEFAULT_WAL_AUTOCHECKPOINT_PAGES = 1000
const DEFAULT_JOURNAL_SIZE_LIMIT_BYTES = 64 * 1024 * 1024
const DEFAULT_RETENTION_DAYS_MS = 180 * 24 * 60 * 60_000
const DEFAULT_SOURCE_PACK: QuerySourcePack = { web: [], local: [] }

export const LATEST_SCHEMA_VERSION = 8

const dynamicImport = Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<Record<string, unknown>>

export function prepare(db: SqliteDatabase, sql: string): SqliteStatement {
  const statement = db.prepare?.(sql) ?? db.query?.(sql)
  if (!statement) throw new Error('SQLite runtime does not support prepared statements')
  return statement
}

export function asRows(value: unknown[]): Row[] {
  return value.filter((row): row is Row => typeof row === 'object' && row !== null)
}

/** Runs `operation` in one IMMEDIATE transaction and rolls back on any error. */
export function inTransaction<T>(db: SqliteDatabase, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE;')
  try {
    const result = operation()
    db.exec('COMMIT;')
    return result
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

function firstValue(row: Row | undefined): unknown {
  if (!row) return undefined
  return Object.values(row)[0]
}

function nullableNumber(value: unknown): number | null {
  return value == null ? null : Number(value)
}

function changedRows(result: unknown): number {
  if (!result || typeof result !== 'object') return 0
  return Number((result as SqliteRunResult).changes ?? 0)
}

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value as number)) : fallback
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.trunc(value as number)) : fallback
}

function hasColumn(db: SqliteDatabase, table: string, column: string): boolean {
  return asRows(prepare(db, `PRAGMA table_info(${table})`).all())
    .some((row) => String(row.name ?? '') === column)
}

function pragmaNumber(db: SqliteDatabase, name: string): number {
  return Number(firstValue(prepare(db, `PRAGMA ${name}`).get() as Row | undefined) ?? 0)
}

function pragmaString(db: SqliteDatabase, name: string): string {
  return String(firstValue(prepare(db, `PRAGMA ${name}`).get() as Row | undefined) ?? '')
}

const migrations: Array<{ version: number; up: (db: SqliteDatabase) => void }> = [
  {
    version: 1,
    up(db) {
      // Version 1 deliberately matches the original unversioned schema. Running
      // these statements adopts an existing database without rewriting data.
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS knowledge_chunks (
          id TEXT PRIMARY KEY,
          file_path TEXT NOT NULL,
          file_name TEXT NOT NULL,
          content TEXT NOT NULL,
          start_line INTEGER NOT NULL,
          end_line INTEGER NOT NULL,
          indexed_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_knowledge_file_path ON knowledge_chunks(file_path);

        CREATE TABLE IF NOT EXISTS search_history (
          query TEXT PRIMARY KEY COLLATE NOCASE,
          mode TEXT NOT NULL,
          focus TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_search_history_created_at ON search_history(created_at DESC);

        CREATE TABLE IF NOT EXISTS collections (
          id TEXT PRIMARY KEY,
          query TEXT NOT NULL,
          answer TEXT NOT NULL,
          sources_json TEXT NOT NULL,
          local_sources_json TEXT,
          research_plan_json TEXT,
          mode TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_collections_created_at ON collections(created_at DESC);

        CREATE TABLE IF NOT EXISTS shared_sessions (
          id TEXT PRIMARY KEY,
          data_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS search_telemetry (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL,
          query TEXT NOT NULL,
          focus TEXT,
          result_count INTEGER NOT NULL DEFAULT 0,
          source_count INTEGER NOT NULL DEFAULT 0,
          latency_ms INTEGER NOT NULL,
          success INTEGER NOT NULL,
          error TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_telemetry_created_at ON search_telemetry(created_at DESC);
      `)
    },
  },
  {
    version: 2,
    up(db) {
      if (!hasColumn(db, 'search_history', 'hit_count')) {
        db.exec('ALTER TABLE search_history ADD COLUMN hit_count INTEGER NOT NULL DEFAULT 1;')
      }
      if (!hasColumn(db, 'shared_sessions', 'revision')) {
        db.exec('ALTER TABLE shared_sessions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;')
      }
      if (!hasColumn(db, 'shared_sessions', 'deleted')) {
        db.exec('ALTER TABLE shared_sessions ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;')
      }
      if (!hasColumn(db, 'search_telemetry', 'request_id')) {
        db.exec('ALTER TABLE search_telemetry ADD COLUMN request_id TEXT;')
      }

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_search_history_rank
          ON search_history(hit_count DESC, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_telemetry_request_id
          ON search_telemetry(request_id);

        CREATE TABLE IF NOT EXISTS query_records (
          request_id TEXT PRIMARY KEY,
          endpoint TEXT NOT NULL,
          query TEXT NOT NULL,
          mode TEXT NOT NULL CHECK (mode IN ('search', 'ai', 'chat', 'research')),
          focus TEXT NOT NULL,
          requested_model TEXT,
          actual_model TEXT,
          answer_text TEXT NOT NULL DEFAULT '',
          source_pack_json TEXT NOT NULL DEFAULT '{"web":[],"local":[]}',
          citation_ids_json TEXT NOT NULL DEFAULT '[]',
          grounding_json TEXT,
          prompt_tokens INTEGER,
          output_tokens INTEGER,
          total_tokens INTEGER,
          token_counts_estimated INTEGER,
          generation_ms INTEGER,
          time_to_first_token_ms INTEGER,
          tokens_per_second REAL,
          end_to_end_ms INTEGER,
          source_count INTEGER NOT NULL DEFAULT 0,
          candidate_source_count INTEGER,
          degraded INTEGER NOT NULL DEFAULT 0,
          outcome TEXT NOT NULL CHECK (
            outcome IN ('running', 'succeeded', 'no_evidence', 'failed', 'aborted', 'interrupted')
          ),
          error TEXT,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_query_records_started_at
          ON query_records(started_at DESC);
        CREATE INDEX IF NOT EXISTS idx_query_records_mode_started_at
          ON query_records(mode, started_at DESC);
        CREATE INDEX IF NOT EXISTS idx_query_records_outcome_started_at
          ON query_records(outcome, started_at DESC);
      `)
    },
  },
  {
    version: 3,
    up(db) {
      if (!hasColumn(db, 'query_records', 'retrieval_diagnostics_json')) {
        db.exec('ALTER TABLE query_records ADD COLUMN retrieval_diagnostics_json TEXT;')
      }
    },
  },
  {
    version: 4,
    up(db) {
      if (!hasColumn(db, 'knowledge_chunks', 'metadata_json')) {
        db.exec("ALTER TABLE knowledge_chunks ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';")
      }
    },
  },
  {
    version: 5,
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS browser_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_key TEXT NOT NULL UNIQUE,
          browser TEXT NOT NULL,
          profile TEXT NOT NULL,
          url TEXT NOT NULL,
          title TEXT NOT NULL,
          visit_count INTEGER NOT NULL DEFAULT 0,
          typed_count INTEGER NOT NULL DEFAULT 0,
          last_visited_at INTEGER NOT NULL DEFAULT 0,
          imported_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_browser_history_last_visited
          ON browser_history(last_visited_at DESC);
        CREATE INDEX IF NOT EXISTS idx_browser_history_url
          ON browser_history(url);

        CREATE VIRTUAL TABLE IF NOT EXISTS browser_history_fts USING fts5(
          title, url, content='browser_history', content_rowid='id',
          tokenize='unicode61 remove_diacritics 2'
        );
        CREATE TRIGGER IF NOT EXISTS browser_history_ai AFTER INSERT ON browser_history BEGIN
          INSERT INTO browser_history_fts(rowid, title, url) VALUES (new.id, new.title, new.url);
        END;
        CREATE TRIGGER IF NOT EXISTS browser_history_ad AFTER DELETE ON browser_history BEGIN
          INSERT INTO browser_history_fts(browser_history_fts, rowid, title, url)
          VALUES ('delete', old.id, old.title, old.url);
        END;
        CREATE TRIGGER IF NOT EXISTS browser_history_au AFTER UPDATE ON browser_history BEGIN
          INSERT INTO browser_history_fts(browser_history_fts, rowid, title, url)
          VALUES ('delete', old.id, old.title, old.url);
          INSERT INTO browser_history_fts(rowid, title, url) VALUES (new.id, new.title, new.url);
        END;
        INSERT INTO browser_history_fts(browser_history_fts) VALUES ('rebuild');
      `)
    },
  },
  {
    version: 6,
    up(db) {
      if (!hasColumn(db, 'query_records', 'execution_trace_json')) {
        db.exec("ALTER TABLE query_records ADD COLUMN execution_trace_json TEXT NOT NULL DEFAULT '[]';")
      }
    },
  },
  {
    version: 7,
    up(db) {
      // Local index v2: chunks stay the durable derived store, but candidate
      // generation moves from a whole-corpus in-memory scan to FTS5. Every
      // ALTER below is constant-default, so SQLite rewrites no existing rows.
      // Existing chunks keep fts_state = 0 until the background backfill
      // tokenizes them in bounded batches after startup.
      const chunkColumns: Array<[string, string]> = [
        ['resource_id', 'TEXT'],
        ['source_kind', 'TEXT'],
        ['extension', 'TEXT'],
        ['modified_at', 'REAL'],
        ['metadata_only', 'INTEGER NOT NULL DEFAULT 0'],
        ['tags_text', "TEXT NOT NULL DEFAULT ''"],
        ['token_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['content_hash', 'TEXT'],
        ['fts_state', 'INTEGER NOT NULL DEFAULT 0'],
      ]
      for (const [column, definition] of chunkColumns) {
        if (!hasColumn(db, 'knowledge_chunks', column)) {
          db.exec(`ALTER TABLE knowledge_chunks ADD COLUMN ${column} ${definition};`)
        }
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_pending
          ON knowledge_chunks(fts_state) WHERE fts_state = 0;
        CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_resource
          ON knowledge_chunks(resource_id);
        CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_modified
          ON knowledge_chunks(modified_at DESC);
        CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_hash
          ON knowledge_chunks(content_hash);

        CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
          terms,
          content = '',
          contentless_delete = 1,
          tokenize = "unicode61 tokenchars '_'"
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts_vocab USING fts5vocab(knowledge_fts, 'row');

        CREATE TABLE IF NOT EXISTS knowledge_files (
          file_path TEXT PRIMARY KEY,
          resource_id TEXT NOT NULL,
          file_name TEXT NOT NULL,
          size INTEGER,
          modified_at REAL,
          content_hash TEXT,
          extractor TEXT,
          source_kind TEXT,
          extension TEXT,
          indexed_bytes INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL CHECK (status IN ('indexed', 'metadata', 'error', 'empty')),
          error TEXT,
          chunk_count INTEGER NOT NULL DEFAULT 0,
          indexed_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_knowledge_files_resource ON knowledge_files(resource_id);
        CREATE INDEX IF NOT EXISTS idx_knowledge_files_hash ON knowledge_files(content_hash);
      `)
    },
  },
  {
    version: 8,
    up(db) {
      // Collections v2. The v1 table is renamed, never dropped: it remains the
      // recovery copy of every pre-1.2 saved answer. The library service
      // converts its rows idempotently on first open.
      const tables = new Set(asRows(prepare(db, "SELECT name FROM sqlite_master WHERE type = 'table'").all())
        .map((row) => String(row.name ?? '')))
      if (tables.has('collections') && !tables.has('legacy_collections_v1')) {
        db.exec('ALTER TABLE collections RENAME TO legacy_collections_v1;')
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS legacy_collections_v1 (
          id TEXT PRIMARY KEY,
          query TEXT NOT NULL,
          answer TEXT NOT NULL,
          sources_json TEXT NOT NULL,
          local_sources_json TEXT,
          research_plan_json TEXT,
          mode TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS library_items (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('answer', 'research', 'search', 'passage', 'source', 'sources', 'note')),
          title TEXT NOT NULL,
          question TEXT NOT NULL DEFAULT '',
          mode TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'trashed')),
          pinned INTEGER NOT NULL DEFAULT 0,
          answer_status TEXT NOT NULL DEFAULT 'none'
            CHECK (answer_status IN ('accepted', 'extractive', 'unverified', 'failed_draft', 'legacy', 'none')),
          authority TEXT NOT NULL DEFAULT 'generated' CHECK (authority IN ('generated', 'user', 'source', 'mixed')),
          note TEXT NOT NULL DEFAULT '',
          current_version INTEGER NOT NULL DEFAULT 1,
          revision INTEGER NOT NULL DEFAULT 1,
          preset TEXT NOT NULL DEFAULT 'complete',
          components_json TEXT NOT NULL DEFAULT '{}',
          scope_json TEXT NOT NULL DEFAULT '{}',
          runtime_json TEXT NOT NULL DEFAULT '{}',
          ledger_json TEXT NOT NULL DEFAULT '{}',
          omissions_json TEXT NOT NULL DEFAULT '[]',
          origin TEXT NOT NULL DEFAULT 'capture'
            CHECK (origin IN ('capture', 'legacy-server', 'legacy-browser', 'import', 'manual')),
          origin_request_id TEXT,
          client_request_id TEXT UNIQUE,
          content_fingerprint TEXT,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          captured_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          archived_at INTEGER,
          trashed_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_library_items_status_updated ON library_items(status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_library_items_created ON library_items(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_library_items_fingerprint ON library_items(content_fingerprint);

        CREATE TABLE IF NOT EXISTS library_item_versions (
          item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
          version INTEGER NOT NULL,
          body_markdown TEXT NOT NULL DEFAULT '',
          body_kind TEXT NOT NULL CHECK (body_kind IN ('answer', 'report', 'selection', 'prose', 'search-snapshot', 'none')),
          citation_style TEXT NOT NULL DEFAULT 'retained' CHECK (citation_style IN ('retained', 'stripped', 'none')),
          partial INTEGER NOT NULL DEFAULT 0,
          selection_json TEXT,
          reason TEXT NOT NULL CHECK (reason IN ('capture', 'edit', 'refresh', 'import', 'legacy')),
          created_at INTEGER NOT NULL,
          PRIMARY KEY (item_id, version)
        );

        CREATE TABLE IF NOT EXISTS library_evidence (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('web', 'history', 'local')),
          identity TEXT NOT NULL,
          url TEXT,
          canonical_url TEXT,
          domain TEXT,
          file_path TEXT,
          resource_label TEXT,
          start_line INTEGER,
          end_line INTEGER,
          title TEXT NOT NULL DEFAULT '',
          published_date TEXT,
          source_modified_at INTEGER,
          retrieved_at INTEGER,
          indexed_at INTEGER,
          provider TEXT,
          engines_json TEXT,
          excerpt TEXT,
          excerpt_kind TEXT NOT NULL DEFAULT 'none' CHECK (excerpt_kind IN ('snippet', 'fetched', 'indexed-passage', 'none')),
          content_hash TEXT,
          snapshot TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_library_evidence_identity ON library_evidence(identity);
        CREATE INDEX IF NOT EXISTS idx_library_evidence_canonical ON library_evidence(canonical_url);
        CREATE INDEX IF NOT EXISTS idx_library_evidence_file ON library_evidence(file_path);

        CREATE TABLE IF NOT EXISTS library_item_evidence (
          item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
          evidence_id TEXT NOT NULL REFERENCES library_evidence(id),
          label TEXT,
          role TEXT NOT NULL CHECK (role IN ('cited', 'retrieved', 'selected')),
          position INTEGER NOT NULL,
          retain_excerpt INTEGER NOT NULL DEFAULT 0,
          retain_snapshot INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (item_id, evidence_id)
        );
        CREATE INDEX IF NOT EXISTS idx_library_item_evidence_evidence ON library_item_evidence(evidence_id);

        CREATE TABLE IF NOT EXISTS library_citations (
          item_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          claim_index INTEGER NOT NULL,
          evidence_id TEXT NOT NULL,
          label TEXT NOT NULL,
          PRIMARY KEY (item_id, version, claim_index, evidence_id),
          FOREIGN KEY (item_id, version) REFERENCES library_item_versions(item_id, version) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS library_collections (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          color TEXT,
          revision INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_library_collections_name ON library_collections(name COLLATE NOCASE);

        CREATE TABLE IF NOT EXISTS library_memberships (
          collection_id TEXT NOT NULL REFERENCES library_collections(id) ON DELETE CASCADE,
          item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
          added_at INTEGER NOT NULL,
          PRIMARY KEY (collection_id, item_id)
        );
        CREATE INDEX IF NOT EXISTS idx_library_memberships_item ON library_memberships(item_id);

        CREATE TABLE IF NOT EXISTS library_tags (
          item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
          tag TEXT NOT NULL COLLATE NOCASE,
          PRIMARY KEY (item_id, tag)
        );
        CREATE INDEX IF NOT EXISTS idx_library_tags_tag ON library_tags(tag);

        CREATE TABLE IF NOT EXISTS library_links (
          from_item TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
          to_item TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
          relation TEXT NOT NULL DEFAULT 'related',
          origin TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'suggested', 'derived')),
          created_at INTEGER NOT NULL,
          PRIMARY KEY (from_item, to_item)
        );
        CREATE INDEX IF NOT EXISTS idx_library_links_to ON library_links(to_item);

        CREATE TABLE IF NOT EXISTS library_views (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          filter_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS preference_records (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('prefer-domain', 'avoid-domain', 'source-feedback')),
          subject TEXT NOT NULL,
          value INTEGER NOT NULL DEFAULT 1,
          note TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          UNIQUE (kind, subject)
        );

        -- Derived recall index. It only ever contains text that an item's
        -- save policy retains, and it can be rebuilt from the tables above.
        CREATE VIRTUAL TABLE IF NOT EXISTS library_fts USING fts5(
          item_id UNINDEXED,
          facet UNINDEXED,
          evidence_id UNINDEXED,
          title,
          body,
          tokenize = "unicode61 tokenchars '_'"
        );
      `)
    },
  },
]

const requiredSchemaColumns: Record<string, string[]> = {
  app_meta: ['key', 'value', 'updated_at'],
  knowledge_chunks: [
    'id', 'file_path', 'file_name', 'content', 'start_line', 'end_line', 'indexed_at', 'metadata_json',
    'resource_id', 'source_kind', 'extension', 'modified_at', 'metadata_only', 'tags_text', 'token_count',
    'content_hash', 'fts_state',
  ],
  knowledge_files: ['file_path', 'resource_id', 'size', 'modified_at', 'content_hash', 'status', 'chunk_count'],
  search_history: ['query', 'mode', 'focus', 'created_at', 'hit_count'],
  legacy_collections_v1: ['id', 'query', 'answer', 'sources_json', 'mode', 'created_at'],
  library_items: [
    'id', 'kind', 'title', 'question', 'status', 'pinned', 'answer_status', 'note', 'current_version',
    'revision', 'components_json', 'omissions_json', 'origin', 'client_request_id', 'captured_at',
  ],
  library_item_versions: ['item_id', 'version', 'body_markdown', 'body_kind', 'citation_style', 'reason'],
  library_evidence: ['id', 'kind', 'identity', 'excerpt', 'excerpt_kind'],
  library_item_evidence: ['item_id', 'evidence_id', 'role', 'retain_excerpt'],
  library_collections: ['id', 'name'],
  library_memberships: ['collection_id', 'item_id'],
  library_tags: ['item_id', 'tag'],
  library_links: ['from_item', 'to_item', 'origin'],
  shared_sessions: ['id', 'data_json', 'updated_at', 'revision', 'deleted'],
  search_telemetry: ['id', 'kind', 'query', 'latency_ms', 'success', 'created_at', 'request_id'],
  browser_history: ['id', 'source_key', 'browser', 'profile', 'url', 'title', 'last_visited_at'],
  query_records: [
    'request_id',
    'query',
    'mode',
    'source_pack_json',
    'retrieval_diagnostics_json',
    'execution_trace_json',
    'outcome',
    'started_at',
    'updated_at',
  ],
}

function validateSchema(db: SqliteDatabase): void {
  for (const [table, requiredColumns] of Object.entries(requiredSchemaColumns)) {
    const actualColumns = new Set(
      asRows(prepare(db, `PRAGMA table_info(${table})`).all()).map((row) => String(row.name ?? ''))
    )
    for (const column of requiredColumns) {
      if (!actualColumns.has(column)) {
        throw new Error(`SQLite schema is incompatible: ${table}.${column} is missing`)
      }
    }
  }
}

/**
 * Writes the irreplaceable tables to a private JSON file before an upgrade.
 * Derived data (chunks, FTS, telemetry) is deliberately excluded: it can be
 * rebuilt, and copying a large index would double disk use on every upgrade.
 */
function writePreMigrationBackup(db: SqliteDatabase, path: string, fromVersion: number, now: () => number): string | null {
  if (path === ':memory:' || fromVersion < 1) return null
  const tables = new Set(asRows(prepare(db, "SELECT name FROM sqlite_master WHERE type = 'table'").all())
    .map((row) => String(row.name ?? '')))
  const dump: Record<string, unknown[]> = {}
  for (const table of ['collections', 'legacy_collections_v1', 'search_history', 'shared_sessions', 'library_items',
    'library_item_versions', 'library_evidence', 'library_item_evidence', 'library_collections', 'library_memberships',
    'library_tags', 'library_links', 'library_views']) {
    if (tables.has(table)) dump[table] = prepare(db, `SELECT * FROM ${table}`).all()
  }
  dump.app_meta = prepare(db, "SELECT * FROM app_meta WHERE key <> 'knowledge_fts_backfill'").all()
  const directory = join(dirname(path), 'backups')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, `keepindex-schema-v${fromVersion}-before-v${LATEST_SCHEMA_VERSION}-${now()}.json`)
  writeFileSync(file, JSON.stringify({
    schema: 'keepindex-pre-migration-backup',
    version: 1,
    fromSchemaVersion: fromVersion,
    toSchemaVersion: LATEST_SCHEMA_VERSION,
    createdAt: new Date(now()).toISOString(),
    tables: dump,
  }), { mode: 0o600 })
  return file
}

function applyMigrations(db: SqliteDatabase, path = ':memory:', now: () => number = Date.now): number {
  const currentVersion = pragmaNumber(db, 'user_version')
  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `SQLite schema version ${currentVersion} is newer than supported version ${LATEST_SCHEMA_VERSION}`
    )
  }
  if (currentVersion === LATEST_SCHEMA_VERSION) {
    validateSchema(db)
    return currentVersion
  }

  // A failed backup aborts the upgrade: the unmigrated database stays usable
  // by the previous release instead of being altered without a recovery copy.
  const backupPath = writePreMigrationBackup(db, path, currentVersion, now)
  if (backupPath) console.log(`[keepindex-database] pre-migration backup written to ${backupPath}`)

  db.exec('BEGIN IMMEDIATE;')
  try {
    for (const migration of migrations) {
      if (migration.version <= currentVersion) continue
      migration.up(db)
      db.exec(`PRAGMA user_version = ${migration.version};`)
    }
    validateSchema(db)
    db.exec('COMMIT;')
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
  return pragmaNumber(db, 'user_version')
}

function mapQueryRecord(row: Row): QueryRecord {
  const citations = parseJson<unknown[]>(row.citation_ids_json, [])
    .filter((value): value is string => typeof value === 'string')
  const sourcePack = parseJson<QuerySourcePack>(row.source_pack_json, DEFAULT_SOURCE_PACK)
  return {
    requestId: String(row.request_id ?? ''),
    endpoint: String(row.endpoint ?? ''),
    query: String(row.query ?? ''),
    mode: String(row.mode ?? 'ai') as QueryRecordMode,
    focus: String(row.focus ?? 'all'),
    requestedModel: row.requested_model == null ? null : String(row.requested_model),
    actualModel: row.actual_model == null ? null : String(row.actual_model),
    answerText: String(row.answer_text ?? ''),
    sourcePack: {
      web: Array.isArray(sourcePack?.web) ? sourcePack.web : [],
      local: Array.isArray(sourcePack?.local) ? sourcePack.local : [],
      ...(Array.isArray(sourcePack?.saved) && sourcePack.saved.length > 0 ? { saved: sourcePack.saved } : {}),
    },
    citationIds: citations,
    grounding: parseJson<unknown | null>(row.grounding_json, null),
    metrics: {
      promptTokens: nullableNumber(row.prompt_tokens),
      outputTokens: nullableNumber(row.output_tokens),
      totalTokens: nullableNumber(row.total_tokens),
      tokenCountsEstimated:
        row.token_counts_estimated == null ? null : Number(row.token_counts_estimated) === 1,
    },
    timings: {
      generationMs: nullableNumber(row.generation_ms),
      timeToFirstTokenMs: nullableNumber(row.time_to_first_token_ms),
      tokensPerSecond: nullableNumber(row.tokens_per_second),
      endToEndMs: nullableNumber(row.end_to_end_ms),
    },
    executionTrace: parseJson<QueryExecutionPhase[]>(row.execution_trace_json, []),
    retrievalDiagnostics: parseJson<QueryRetrievalDiagnostics | null>(
      row.retrieval_diagnostics_json,
      null
    ),
    sourceCount: Number(row.source_count ?? 0),
    candidateSourceCount: nullableNumber(row.candidate_source_count),
    degraded: Number(row.degraded ?? 0) === 1,
    outcome: String(row.outcome ?? 'failed') as QueryRecordOutcome,
    error: row.error == null ? null : String(row.error),
    startedAt: Number(row.started_at ?? 0),
    completedAt: nullableNumber(row.completed_at),
    updatedAt: Number(row.updated_at ?? 0),
  }
}

function toQuerySummary(record: QueryRecord): QueryRecordSummary {
  const { answerText: _answerText, sourcePack: _sourcePack, citationIds: _citationIds, grounding: _grounding, ...summary } = record
  return summary
}

export function createDatabaseService(options: DatabaseServiceOptions = {}) {
  const path = options.path ?? DEFAULT_DATABASE_PATH
  const now = options.now ?? Date.now
  const walAutoCheckpointPages = positiveInteger(
    options.walAutoCheckpointPages,
    DEFAULT_WAL_AUTOCHECKPOINT_PAGES
  )
  const journalSizeLimitBytes = positiveInteger(
    options.journalSizeLimitBytes,
    DEFAULT_JOURNAL_SIZE_LIMIT_BYTES
  )
  const retention = {
    telemetryMaxRows: nonNegativeInteger(options.retention?.telemetryMaxRows, 100_000),
    telemetryMaxAgeMs:
      options.retention?.telemetryMaxAgeMs === null
        ? null
        : nonNegativeInteger(options.retention?.telemetryMaxAgeMs, DEFAULT_RETENTION_DAYS_MS),
    queryRecordMaxRows: nonNegativeInteger(options.retention?.queryRecordMaxRows, 10_000),
    queryRecordMaxAgeMs:
      options.retention?.queryRecordMaxAgeMs === null
        ? null
        : nonNegativeInteger(options.retention?.queryRecordMaxAgeMs, DEFAULT_RETENTION_DAYS_MS),
    searchHistoryMaxRows: nonNegativeInteger(options.retention?.searchHistoryMaxRows, 200),
    maxDeleteRowsPerTable: positiveInteger(options.retention?.maxDeleteRowsPerTable, 10_000),
  }

  let databasePromise: Promise<SqliteDatabase> | null = null
  let diagnostics: DatabaseDiagnostics = {
    path,
    reachable: false,
    lastPingAt: null,
    schemaVersion: 0,
    expectedSchemaVersion: LATEST_SCHEMA_VERSION,
    journalMode: '',
    walAutoCheckpointPages,
    journalSizeLimitBytes,
    integrity: {
      kind: 'quick',
      status: 'unknown',
      messages: [],
      checkedAt: null,
      durationMs: null,
    },
    checkpoint: null,
    maintenance: {
      lastRunAt: null,
      lastOptimizeAt: null,
      deletedTelemetryRows: 0,
      deletedQueryRows: 0,
      deletedHistoryRows: 0,
    },
  }

  function refreshPragmaDiagnostics(db: SqliteDatabase): void {
    diagnostics = {
      ...diagnostics,
      reachable: true,
      schemaVersion: pragmaNumber(db, 'user_version'),
      journalMode: pragmaString(db, 'journal_mode'),
      walAutoCheckpointPages: pragmaNumber(db, 'wal_autocheckpoint'),
      journalSizeLimitBytes: pragmaNumber(db, 'journal_size_limit'),
    }
  }

  function runIntegrityCheckRaw(
    db: SqliteDatabase,
    kind: 'quick' | 'full'
  ): DatabaseIntegrityDiagnostics {
    const startedAt = now()
    const pragma = kind === 'full' ? 'integrity_check' : 'quick_check(1)'
    const messages = asRows(prepare(db, `PRAGMA ${pragma}`).all())
      .map((row) => String(firstValue(row) ?? ''))
      .filter(Boolean)
    const foreignKeyRows = asRows(prepare(db, 'PRAGMA foreign_key_check').all())
    if (foreignKeyRows.length > 0) {
      messages.push(...foreignKeyRows.map((row) => `foreign key violation: ${JSON.stringify(row)}`))
    }
    const status = messages.length > 0 && messages.every((message) => message.toLowerCase() === 'ok')
      ? 'ok'
      : 'failed'
    return {
      kind,
      status,
      messages,
      checkedAt: now(),
      durationMs: Math.max(0, now() - startedAt),
    }
  }

  async function openDatabase(): Promise<SqliteDatabase> {
    if (path !== ':memory:') await mkdir(dirname(path), { recursive: true })

    let db: SqliteDatabase
    if ('Bun' in globalThis) {
      const sqliteModule = await dynamicImport('bun:sqlite') as {
        Database?: new (
          path: string,
          options?: { create?: boolean; strict?: boolean }
        ) => SqliteDatabase
      }
      if (!sqliteModule.Database) throw new Error('bun:sqlite Database export unavailable')
      db = new sqliteModule.Database(path, { create: true, strict: true })
    } else {
      const sqliteModule = await dynamicImport('node:sqlite') as {
        DatabaseSync?: new (path: string) => SqliteDatabase
      }
      if (!sqliteModule.DatabaseSync) throw new Error('node:sqlite DatabaseSync export unavailable')
      db = new sqliteModule.DatabaseSync(path)
    }

    try {
      db.exec('PRAGMA journal_mode = WAL;')
      db.exec('PRAGMA synchronous = NORMAL;')
      db.exec('PRAGMA foreign_keys = ON;')
      db.exec('PRAGMA busy_timeout = 5000;')
      db.exec(`PRAGMA wal_autocheckpoint = ${walAutoCheckpointPages};`)
      db.exec(`PRAGMA journal_size_limit = ${journalSizeLimitBytes};`)
      applyMigrations(db, path, now)
      db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)

      const startupAt = now()
      prepare(
        db,
        `UPDATE query_records
         SET outcome = 'interrupted',
             error = COALESCE(error, 'Server restarted before completion'),
             completed_at = ?, updated_at = ?
         WHERE outcome = 'running'`
      ).run(startupAt, startupAt)

      db.exec('PRAGMA optimize=0x10002;')
      refreshPragmaDiagnostics(db)
      diagnostics.integrity = runIntegrityCheckRaw(db, 'quick')
      diagnostics.maintenance.lastOptimizeAt = now()
      return db
    } catch (error) {
      db.close?.()
      throw error
    }
  }

  async function getDatabase(): Promise<SqliteDatabase> {
    if (!databasePromise) {
      databasePromise = openDatabase().catch((error) => {
        databasePromise = null
        diagnostics = { ...diagnostics, reachable: false }
        throw error
      })
    }
    return databasePromise
  }

  async function close(): Promise<void> {
    if (!databasePromise) return
    const db = await databasePromise
    db.close?.()
    databasePromise = null
    diagnostics = { ...diagnostics, reachable: false }
  }

  async function loadKnowledgeSnapshot(): Promise<{
    path: string | null
    resources: PersistedKnowledgeResource[]
    chunks: PersistedKnowledgeChunk[]
  }> {
    const db = await getDatabase()
    const pathRow = prepare(db, "SELECT value, updated_at FROM app_meta WHERE key = 'knowledge_path'").get() as Row | undefined
    const resourcesRow = prepare(db, "SELECT value FROM app_meta WHERE key = 'knowledge_resources'").get() as Row | undefined
    const rows = asRows(
      prepare(
        db,
        'SELECT id, file_path, file_name, content, start_line, end_line, metadata_json FROM knowledge_chunks ORDER BY rowid'
      ).all()
    )
    const knowledgePath = typeof pathRow?.value === 'string' ? pathRow.value : null
    const chunks = rows.map((row) => ({
      id: String(row.id ?? ''),
      filePath: String(row.file_path ?? ''),
      fileName: String(row.file_name ?? ''),
      content: String(row.content ?? ''),
      startLine: Number(row.start_line ?? 1),
      endLine: Number(row.end_line ?? row.start_line ?? 1),
      metadata: parseJson<KnowledgeChunkMetadata>(row.metadata_json, {}),
    }))
    const storedResources = parseJson<PersistedKnowledgeResource[]>(resourcesRow?.value, [])
    const resources = storedResources.length > 0
      ? storedResources
      : knowledgePath
        ? [{
            id: 'imported-primary',
            path: knowledgePath,
            label: knowledgePath.split('/').filter(Boolean).pop() ?? 'Primary vault',
            kind: 'folder' as const,
            indexedAt: Number(pathRow?.updated_at ?? 0),
            latestModifiedAt: 0,
            fileCount: new Set(chunks.map((chunk) => chunk.filePath)).size,
            chunkCount: chunks.length,
            indexedBytes: chunks.reduce((total, chunk) => total + chunk.content.length, 0),
            noteCount: new Set(chunks.filter((chunk) => chunk.metadata?.sourceKind === 'note').map((chunk) => chunk.filePath)).size,
            documentCount: new Set(chunks.filter((chunk) => chunk.metadata?.sourceKind === 'document').map((chunk) => chunk.filePath)).size,
            codeFileCount: new Set(chunks.filter((chunk) => chunk.metadata?.sourceKind === 'code').map((chunk) => chunk.filePath)).size,
            metadataFileCount: new Set(chunks.filter((chunk) => chunk.metadata?.metadataOnly).map((chunk) => chunk.filePath)).size,
            formatCounts: {},
            capped: false,
            skippedLargeFiles: 0,
            skippedSensitiveFiles: 0,
            skippedUnreadableFiles: 0,
          }]
        : []
    return { path: knowledgePath, resources, chunks }
  }

  /**
   * The resource registry without chunk bodies. A legacy single-path install
   * without a stored registry is described from SQL aggregates instead of
   * loading its whole corpus into memory.
   */
  async function loadKnowledgeResources(): Promise<{ path: string | null; resources: PersistedKnowledgeResource[] }> {
    const db = await getDatabase()
    const pathRow = prepare(db, "SELECT value, updated_at FROM app_meta WHERE key = 'knowledge_path'").get() as Row | undefined
    const resourcesRow = prepare(db, "SELECT value FROM app_meta WHERE key = 'knowledge_resources'").get() as Row | undefined
    const knowledgePath = typeof pathRow?.value === 'string' ? pathRow.value : null
    const stored = parseJson<PersistedKnowledgeResource[]>(resourcesRow?.value, [])
    if (stored.length > 0 || !knowledgePath) return { path: knowledgePath, resources: stored }
    const aggregate = prepare(
      db,
      `SELECT COUNT(*) AS chunks, COUNT(DISTINCT file_path) AS files, COALESCE(SUM(LENGTH(content)), 0) AS bytes
       FROM knowledge_chunks`
    ).get() as Row | undefined
    return {
      path: knowledgePath,
      resources: [{
        id: 'imported-primary',
        path: knowledgePath,
        label: knowledgePath.split('/').filter(Boolean).pop() ?? 'Primary vault',
        kind: 'folder',
        indexedAt: Number(pathRow?.updated_at ?? 0),
        latestModifiedAt: 0,
        fileCount: Number(aggregate?.files ?? 0),
        chunkCount: Number(aggregate?.chunks ?? 0),
        indexedBytes: Number(aggregate?.bytes ?? 0),
        formatCounts: {},
        capped: false,
        skippedLargeFiles: 0,
        skippedSensitiveFiles: 0,
        skippedUnreadableFiles: 0,
      }],
    }
  }

  async function saveKnowledgeResources(knowledgePath: string | null, resources: PersistedKnowledgeResource[]): Promise<void> {
    const db = await getDatabase()
    const timestamp = now()
    inTransaction(db, () => {
      prepare(
        db,
        `INSERT INTO app_meta (key, value, updated_at) VALUES ('knowledge_resources', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(JSON.stringify(resources), timestamp)
      if (knowledgePath) {
        prepare(
          db,
          `INSERT INTO app_meta (key, value, updated_at) VALUES ('knowledge_path', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).run(knowledgePath, timestamp)
      } else {
        prepare(db, "DELETE FROM app_meta WHERE key = 'knowledge_path'").run()
      }
    })
  }

  async function replaceKnowledgeSnapshot(
    knowledgePath: string | null,
    chunks: PersistedKnowledgeChunk[],
    resources: PersistedKnowledgeResource[]
  ): Promise<void> {
    const db = await getDatabase()
    const timestamp = now()
    db.exec('BEGIN IMMEDIATE;')
    try {
      // Replaced rows enter with fts_state = 0 and are tokenized by the
      // local index backfill, so the FTS table and manifest restart empty.
      db.exec("INSERT INTO knowledge_fts (knowledge_fts) VALUES ('delete-all');")
      db.exec('DELETE FROM knowledge_files;')
      db.exec('DELETE FROM knowledge_chunks;')
      const insert = prepare(
        db,
        `INSERT INTO knowledge_chunks
         (id, file_path, file_name, content, start_line, end_line, indexed_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const chunk of chunks) {
        insert.run(
          chunk.id,
          chunk.filePath,
          chunk.fileName,
          chunk.content,
          chunk.startLine,
          chunk.endLine,
          timestamp,
          JSON.stringify(chunk.metadata ?? {})
        )
      }
      prepare(
        db,
        `INSERT INTO app_meta (key, value, updated_at) VALUES ('knowledge_resources', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(JSON.stringify(resources), timestamp)
      if (knowledgePath) {
        prepare(
          db,
          `INSERT INTO app_meta (key, value, updated_at) VALUES ('knowledge_path', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).run(knowledgePath, timestamp)
      } else {
        prepare(db, "DELETE FROM app_meta WHERE key = 'knowledge_path'").run()
      }
      db.exec('COMMIT;')
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  }

  async function clearKnowledgeSnapshot(): Promise<void> {
    const db = await getDatabase()
    db.exec('BEGIN IMMEDIATE;')
    try {
      db.exec("INSERT INTO knowledge_fts (knowledge_fts) VALUES ('delete-all');")
      db.exec('DELETE FROM knowledge_files;')
      db.exec('DELETE FROM knowledge_chunks;')
      prepare(db, "DELETE FROM app_meta WHERE key IN ('knowledge_path', 'knowledge_resources')").run()
      db.exec('COMMIT;')
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  }

  async function listSearchHistory(limit = 50): Promise<Array<{
    query: string
    mode: string
    focus: string
    createdAt: number
    hitCount: number
  }>> {
    const db = await getDatabase()
    const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit)))
    const rows = asRows(
      prepare(
        db,
        `SELECT query, mode, focus, created_at, hit_count
         FROM search_history
         ORDER BY hit_count DESC, created_at DESC
         LIMIT ?`
      ).all(safeLimit)
    )
    return rows.map((row) => ({
      query: String(row.query ?? ''),
      mode: String(row.mode ?? 'ai'),
      focus: String(row.focus ?? 'all'),
      createdAt: Number(row.created_at ?? 0),
      hitCount: Number(row.hit_count ?? 1),
    }))
  }

  async function upsertSearchHistory(query: string, mode = 'ai', focus = 'all'): Promise<void> {
    const db = await getDatabase()
    prepare(
      db,
      `INSERT INTO search_history (query, mode, focus, created_at, hit_count)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(query) DO UPDATE SET
         mode = excluded.mode,
         focus = excluded.focus,
         created_at = excluded.created_at,
         hit_count = search_history.hit_count + 1`
    ).run(query, mode, focus, now())
  }

  async function deleteSearchHistory(query: string): Promise<void> {
    const db = await getDatabase()
    prepare(db, 'DELETE FROM search_history WHERE query = ?').run(query)
  }

  async function clearSearchHistory(): Promise<void> {
    const db = await getDatabase()
    db.exec('DELETE FROM search_history;')
  }

  /** Pre-1.2 saved answers, preserved verbatim for recovery and conversion. */
  async function listLegacyCollections(): Promise<PersistedCollection[]> {
    const db = await getDatabase()
    const rows = asRows(
      prepare(
        db,
        `SELECT id, query, answer, sources_json, local_sources_json,
                research_plan_json, mode, created_at
         FROM legacy_collections_v1 ORDER BY created_at DESC`
      ).all()
    )
    return rows.map((row) => ({
      id: String(row.id ?? ''),
      query: String(row.query ?? ''),
      answer: String(row.answer ?? ''),
      sources: parseJson<unknown[]>(row.sources_json, []),
      localSources: parseJson<unknown[] | undefined>(row.local_sources_json, undefined),
      researchPlan: parseJson<string[] | undefined>(row.research_plan_json, undefined),
      mode: row.mode === 'search' || row.mode === 'research' ? row.mode : 'ai',
      createdAt: Number(row.created_at ?? 0),
    }))
  }

  /** The opened handle for modules that own their own tables (library, local index). */
  async function getHandle(): Promise<SqliteDatabase> {
    return getDatabase()
  }

  function readSharedSessionRecord(db: SqliteDatabase): SharedSessionRecord {
    const row = prepare(
      db,
      "SELECT data_json, updated_at, revision, deleted FROM shared_sessions WHERE id = 'shared'"
    ).get() as Row | undefined
    if (!row) return { session: null, revision: 0, updatedAt: null, deleted: false }
    const deleted = Number(row.deleted ?? 0) === 1
    const session = deleted ? null : parseJson<SharedSession | null>(row.data_json, null)
    return {
      session,
      revision: Number(row.revision ?? 0),
      updatedAt: nullableNumber(row.updated_at),
      deleted: deleted || session == null,
    }
  }

  async function getSharedSessionRecord(): Promise<SharedSessionRecord> {
    return readSharedSessionRecord(await getDatabase())
  }

  async function getSharedSession(): Promise<SharedSession | null> {
    return (await getSharedSessionRecord()).session
  }

  async function mutateSharedSession(
    session: SharedSession | null,
    expectedRevision?: number
  ): Promise<SharedSessionMutationResult> {
    const db = await getDatabase()
    db.exec('BEGIN IMMEDIATE;')
    try {
      const current = readSharedSessionRecord(db)
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        db.exec('COMMIT;')
        return { ok: false, conflict: true, record: current }
      }
      const timestamp = now()
      const nextRevision = current.revision + 1
      prepare(
        db,
        `INSERT INTO shared_sessions (id, data_json, updated_at, revision, deleted)
         VALUES ('shared', ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           data_json = excluded.data_json,
           updated_at = excluded.updated_at,
           revision = excluded.revision,
           deleted = excluded.deleted`
      ).run(JSON.stringify(session), timestamp, nextRevision, session == null ? 1 : 0)
      const record = readSharedSessionRecord(db)
      db.exec('COMMIT;')
      return { ok: true, record }
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  }

  async function compareAndSwapSharedSession(
    session: SharedSession | null,
    expectedRevision: number
  ): Promise<SharedSessionMutationResult> {
    return mutateSharedSession(session, Math.max(0, Math.trunc(expectedRevision)))
  }

  async function saveSharedSessionIfRevision(
    session: SharedSession,
    expectedRevision: number
  ): Promise<SharedSessionMutationResult> {
    return compareAndSwapSharedSession(session, expectedRevision)
  }

  async function clearSharedSessionIfRevision(
    expectedRevision: number
  ): Promise<SharedSessionMutationResult> {
    return compareAndSwapSharedSession(null, expectedRevision)
  }

  async function saveSharedSession(session: SharedSession): Promise<void> {
    await mutateSharedSession(session)
  }

  async function clearSharedSession(): Promise<void> {
    await mutateSharedSession(null)
  }

  async function beginQueryRecord(input: BeginQueryRecordInput): Promise<QueryRecord> {
    const db = await getDatabase()
    const requestId = input.requestId?.trim() || crypto.randomUUID()
    const startedAt = input.startedAt ?? now()
    prepare(
      db,
      `INSERT INTO query_records
        (request_id, endpoint, query, mode, focus, requested_model,
         source_pack_json, citation_ids_json, outcome, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'running', ?, ?)`
    ).run(
      requestId,
      input.endpoint?.trim() || `/api/${input.mode}`,
      input.query,
      input.mode,
      input.focus ?? 'all',
      input.requestedModel ?? null,
      JSON.stringify(DEFAULT_SOURCE_PACK),
      startedAt,
      startedAt
    )
    const record = await getQueryRecord(requestId)
    if (!record) throw new Error('Failed to create query record')
    return record
  }

  async function getQueryRecord(requestId: string): Promise<QueryRecord | null> {
    const db = await getDatabase()
    const row = prepare(db, 'SELECT * FROM query_records WHERE request_id = ?').get(requestId) as Row | undefined
    return row ? mapQueryRecord(row) : null
  }

  async function completeQueryRecord(
    requestId: string,
    input: CompleteQueryRecordInput
  ): Promise<QueryRecord | null> {
    const db = await getDatabase()
    const existingRow = prepare(db, 'SELECT * FROM query_records WHERE request_id = ?').get(requestId) as Row | undefined
    if (!existingRow) return null
    const existing = mapQueryRecord(existingRow)
    const completedAt = input.completedAt ?? now()
    const metrics = input.metrics === undefined || input.metrics === null
      ? existing.metrics
      : { ...existing.metrics, ...input.metrics }
    const timings = input.timings === undefined || input.timings === null
      ? existing.timings
      : { ...existing.timings, ...input.timings }
    const sourcePack = input.sourcePack ?? existing.sourcePack
    const citationIds = input.citationIds ?? existing.citationIds
    const grounding = Object.prototype.hasOwnProperty.call(input, 'grounding')
      ? input.grounding ?? null
      : existing.grounding
    const retrievalDiagnostics = Object.prototype.hasOwnProperty.call(input, 'retrievalDiagnostics')
      ? input.retrievalDiagnostics ?? null
      : existing.retrievalDiagnostics

    prepare(
      db,
      `UPDATE query_records SET
         actual_model = ?, answer_text = ?, source_pack_json = ?, citation_ids_json = ?,
         grounding_json = ?, execution_trace_json = ?, prompt_tokens = ?, output_tokens = ?, total_tokens = ?,
         token_counts_estimated = ?, generation_ms = ?, time_to_first_token_ms = ?,
         tokens_per_second = ?, end_to_end_ms = ?, source_count = ?,
         candidate_source_count = ?, retrieval_diagnostics_json = ?, degraded = ?, outcome = ?, error = ?,
         completed_at = ?, updated_at = ?
       WHERE request_id = ?`
    ).run(
      input.actualModel === undefined ? existing.actualModel : input.actualModel,
      input.answerText ?? existing.answerText,
      JSON.stringify(sourcePack),
      JSON.stringify(citationIds),
      grounding == null ? null : JSON.stringify(grounding),
      JSON.stringify(redactDiagnostics(input.executionTrace ?? existing.executionTrace)),
      metrics.promptTokens ?? null,
      metrics.outputTokens ?? null,
      metrics.totalTokens ?? null,
      metrics.tokenCountsEstimated == null ? null : metrics.tokenCountsEstimated ? 1 : 0,
      timings.generationMs ?? null,
      timings.timeToFirstTokenMs ?? null,
      timings.tokensPerSecond ?? null,
      timings.endToEndMs ?? Math.max(0, completedAt - existing.startedAt),
      input.sourceCount ?? existing.sourceCount,
      input.candidateSourceCount === undefined
        ? existing.candidateSourceCount
        : input.candidateSourceCount,
      retrievalDiagnostics == null ? null : JSON.stringify(redactDiagnostics(retrievalDiagnostics)),
      input.degraded === undefined ? (existing.degraded ? 1 : 0) : input.degraded ? 1 : 0,
      input.outcome,
      input.error === undefined ? existing.error : input.error,
      completedAt,
      completedAt,
      requestId
    )
    return getQueryRecord(requestId)
  }

  async function listQueryRecords(
    optionsOrLimit: QueryRecordListOptions | number = {}
  ): Promise<QueryRecordSummary[]> {
    const db = await getDatabase()
    const options = typeof optionsOrLimit === 'number' ? { limit: optionsOrLimit } : optionsOrLimit
    const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)))
    const conditions: string[] = []
    const values: SqlValue[] = []
    if (options.before != null && Number.isFinite(options.before)) {
      conditions.push('started_at < ?')
      values.push(Math.trunc(options.before))
    }
    if (options.mode) {
      conditions.push('mode = ?')
      values.push(options.mode)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const rows = asRows(
      prepare(
        db,
        `SELECT request_id, endpoint, query, mode, focus, requested_model, actual_model,
                prompt_tokens, output_tokens, total_tokens, token_counts_estimated,
                generation_ms, time_to_first_token_ms, tokens_per_second, end_to_end_ms,
                source_count, candidate_source_count, retrieval_diagnostics_json,
                execution_trace_json, degraded, outcome, error,
                started_at, completed_at, updated_at,
                '' AS answer_text, '{"web":[],"local":[]}' AS source_pack_json,
                '[]' AS citation_ids_json, NULL AS grounding_json
         FROM query_records ${where} ORDER BY started_at DESC LIMIT ?`
      )
        .all(...values, limit)
    )
    return rows.map((row) => toQuerySummary(mapQueryRecord(row)))
  }

  async function clearQueryRecords(): Promise<void> {
    const db = await getDatabase()
    db.exec('DELETE FROM query_records;')
  }

  async function upsertBrowserHistory(entries: BrowserHistoryEntry[]): Promise<{ imported: number; total: number }> {
    const db = await getDatabase()
    const timestamp = now()
    const upsert = prepare(
      db,
      `INSERT INTO browser_history
        (source_key, browser, profile, url, title, visit_count, typed_count, last_visited_at, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_key) DO UPDATE SET
         browser = excluded.browser,
         profile = excluded.profile,
         url = excluded.url,
         title = excluded.title,
         visit_count = excluded.visit_count,
         typed_count = excluded.typed_count,
         last_visited_at = excluded.last_visited_at,
         imported_at = excluded.imported_at`
    )
    let imported = 0
    db.exec('BEGIN IMMEDIATE;')
    try {
      for (const entry of entries) {
        const url = entry.url.trim()
        if (!url || !/^https?:\/\//i.test(url)) continue
        upsert.run(
          entry.sourceKey.slice(0, 5000),
          entry.browser.slice(0, 60),
          entry.profile.slice(0, 160),
          url.slice(0, 5000),
          (entry.title.trim() || url).slice(0, 1000),
          Math.max(0, Math.trunc(entry.visitCount)),
          Math.max(0, Math.trunc(entry.typedCount)),
          Math.max(0, Math.trunc(entry.lastVisitedAt)),
          timestamp
        )
        imported += 1
      }
      db.exec('COMMIT;')
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
    const totalRow = prepare(db, 'SELECT COUNT(*) AS count FROM browser_history').get() as Row | undefined
    return { imported, total: Number(totalRow?.count ?? 0) }
  }

  async function searchBrowserHistory(query: string, limit = 10): Promise<BrowserHistorySearchResult[]> {
    const db = await getDatabase()
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)))
    const terms = Array.from(
      new Set(Array.from(query.toLowerCase().matchAll(/[\p{L}\p{N}_-]+/gu), (match) => match[0]))
    ).filter((term) => term.length >= 2)
    if (terms.length === 0) return []
    // A bare prefix term for a function word ("or", "in", "to") OR-matches
    // nearly every row and swamps the selective terms. tokenizeQuery carries the
    // shared stopword policy; it only reads ASCII, so other scripts are kept.
    const selective = terms.filter((term) => !/^[a-z0-9_]+$/.test(term) || tokenizeQuery(term).length > 0)
    // A query made entirely of function words still searches for what it has.
    const searchTerms = (selective.length > 0 ? selective : terms).slice(0, 12)
    const ftsQuery = searchTerms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(' OR ')
    const rows = asRows(
      prepare(
        db,
        `SELECT b.source_key, b.browser, b.profile, b.url, b.title,
                b.visit_count, b.typed_count, b.last_visited_at,
                bm25(browser_history_fts, 8.0, 2.0) AS lexical_rank
         FROM browser_history_fts
         JOIN browser_history b ON b.id = browser_history_fts.rowid
         WHERE browser_history_fts MATCH ?
         ORDER BY lexical_rank ASC, b.typed_count DESC, b.visit_count DESC, b.last_visited_at DESC
         LIMIT ?`
      ).all(ftsQuery, Math.min(500, safeLimit * 8))
    )

    const byUrl = new Map<string, BrowserHistorySearchResult>()
    for (const row of rows) {
      const url = String(row.url ?? '')
      // FTS5 bm25 is negative and more negative means a better match. Map its
      // magnitude onto an increasing 0..1 scale so the strongest lexical match
      // contributes most while staying commensurate with the signals below.
      const lexicalStrength = Math.max(0, -Number(row.lexical_rank ?? 0))
      const lexical = lexicalStrength / (1 + lexicalStrength)
      const lastVisitedAt = Number(row.last_visited_at ?? 0)
      const ageDays = Math.max(0, (now() - lastVisitedAt) / 86_400_000)
      const freshness = Math.exp(-Math.LN2 * ageDays / 365)
      const popularity = Math.min(1, Math.log1p(Number(row.visit_count ?? 0)) / Math.log(50))
      const typed = Math.min(1, Math.log1p(Number(row.typed_count ?? 0)) / Math.log(12))
      const result: BrowserHistorySearchResult = {
        sourceKey: String(row.source_key ?? ''),
        browser: String(row.browser ?? ''),
        profile: String(row.profile ?? ''),
        url,
        title: String(row.title ?? url),
        visitCount: Number(row.visit_count ?? 0),
        typedCount: Number(row.typed_count ?? 0),
        lastVisitedAt,
        score: Number((lexical + freshness * 0.28 + popularity * 0.2 + typed * 0.14).toFixed(6)),
      }
      // Dedupe on the key the fusion layer uses, so http/https, www, trailing
      // slash and tracking-parameter spellings of one page cannot each take a
      // rank and stack their contributions. The winner keeps its display URL.
      const key = canonicalizeUrl(url)
      const existing = byUrl.get(key)
      if (!existing || result.score > existing.score) byUrl.set(key, result)
    }
    return Array.from(byUrl.values())
      .sort((a, b) => b.score - a.score || b.lastVisitedAt - a.lastVisitedAt || a.url.localeCompare(b.url))
      .slice(0, safeLimit)
  }

  async function getBrowserHistoryStatus(): Promise<{
    indexed: boolean
    entryCount: number
    latestVisitedAt: number | null
    lastImportedAt: number | null
    sources: Array<{ browser: string; profile: string; entryCount: number; lastImportedAt: number }>
  }> {
    const db = await getDatabase()
    const aggregate = prepare(
      db,
      `SELECT COUNT(*) AS count, MAX(last_visited_at) AS latest_visited_at,
              MAX(imported_at) AS last_imported_at FROM browser_history`
    ).get() as Row | undefined
    const sourceRows = asRows(prepare(
      db,
      `SELECT browser, profile, COUNT(*) AS count, MAX(imported_at) AS last_imported_at
       FROM browser_history GROUP BY browser, profile ORDER BY browser, profile`
    ).all())
    const entryCount = Number(aggregate?.count ?? 0)
    return {
      indexed: entryCount > 0,
      entryCount,
      latestVisitedAt: nullableNumber(aggregate?.latest_visited_at),
      lastImportedAt: nullableNumber(aggregate?.last_imported_at),
      sources: sourceRows.map((row) => ({
        browser: String(row.browser ?? ''),
        profile: String(row.profile ?? ''),
        entryCount: Number(row.count ?? 0),
        lastImportedAt: Number(row.last_imported_at ?? 0),
      })),
    }
  }

  async function clearBrowserHistory(): Promise<void> {
    const db = await getDatabase()
    db.exec('DELETE FROM browser_history;')
  }

  async function recordTelemetry(event: TelemetryEvent): Promise<void> {
    const db = await getDatabase()
    prepare(
      db,
      `INSERT INTO search_telemetry
        (kind, request_id, query, focus, result_count, source_count, latency_ms,
         success, error, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      event.kind,
      event.requestId ?? null,
      event.query,
      event.focus ?? null,
      event.resultCount ?? 0,
      event.sourceCount ?? 0,
      Math.max(0, Math.trunc(event.latencyMs)),
      event.success ? 1 : 0,
      event.error ?? null,
      event.metadata ? JSON.stringify(redactDiagnostics(event.metadata)) : null,
      now()
    )
  }

  async function clearTelemetry(): Promise<void> {
    const db = await getDatabase()
    db.exec('DELETE FROM search_telemetry;')
  }

  async function getTelemetrySummary(): Promise<{
    totalRequests: number
    successfulRequests: number
    averageLatencyMs: number
    latestAt: number | null
    byKind: Array<{ kind: string; count: number; averageLatencyMs: number }>
  }> {
    const db = await getDatabase()
    const aggregate = prepare(
      db,
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(success), 0) AS successful,
              COALESCE(AVG(latency_ms), 0) AS average_latency,
              MAX(created_at) AS latest_at
       FROM search_telemetry`
    ).get() as Row | undefined
    const byKindRows = asRows(
      prepare(
        db,
        `SELECT kind, COUNT(*) AS count, COALESCE(AVG(latency_ms), 0) AS average_latency
         FROM search_telemetry GROUP BY kind ORDER BY count DESC`
      ).all()
    )
    return {
      totalRequests: Number(aggregate?.total ?? 0),
      successfulRequests: Number(aggregate?.successful ?? 0),
      averageLatencyMs: Math.round(Number(aggregate?.average_latency ?? 0)),
      latestAt: aggregate?.latest_at == null ? null : Number(aggregate.latest_at),
      byKind: byKindRows.map((row) => ({
        kind: String(row.kind ?? ''),
        count: Number(row.count ?? 0),
        averageLatencyMs: Math.round(Number(row.average_latency ?? 0)),
      })),
    }
  }

  function deleteTelemetryRows(db: SqliteDatabase): number {
    let deleted = 0
    let remainingBudget = retention.maxDeleteRowsPerTable
    if (retention.telemetryMaxAgeMs !== null && remainingBudget > 0) {
      const cutoff = now() - retention.telemetryMaxAgeMs
      deleted += changedRows(prepare(
        db,
        `DELETE FROM search_telemetry WHERE id IN (
           SELECT id FROM search_telemetry WHERE created_at < ? ORDER BY id ASC LIMIT ?
         )`
      ).run(cutoff, remainingBudget))
      remainingBudget = Math.max(0, remainingBudget - deleted)
    }
    if (remainingBudget > 0) {
      const countRow = prepare(db, 'SELECT COUNT(*) AS count FROM search_telemetry').get() as Row | undefined
      const excess = Math.max(0, Number(countRow?.count ?? 0) - retention.telemetryMaxRows)
      const toDelete = Math.min(excess, remainingBudget)
      if (toDelete > 0) {
        deleted += changedRows(prepare(
          db,
          `DELETE FROM search_telemetry WHERE id IN (
             SELECT id FROM search_telemetry ORDER BY id ASC LIMIT ?
           )`
        ).run(toDelete))
      }
    }
    return deleted
  }

  function deleteQueryRows(db: SqliteDatabase): number {
    let deleted = 0
    let remainingBudget = retention.maxDeleteRowsPerTable
    if (retention.queryRecordMaxAgeMs !== null && remainingBudget > 0) {
      const cutoff = now() - retention.queryRecordMaxAgeMs
      deleted += changedRows(prepare(
        db,
        `DELETE FROM query_records WHERE request_id IN (
           SELECT request_id FROM query_records
           WHERE outcome <> 'running' AND COALESCE(completed_at, started_at) < ?
           ORDER BY started_at ASC LIMIT ?
         )`
      ).run(cutoff, remainingBudget))
      remainingBudget = Math.max(0, remainingBudget - deleted)
    }
    if (remainingBudget > 0) {
      const countRow = prepare(
        db,
        "SELECT COUNT(*) AS count FROM query_records WHERE outcome <> 'running'"
      ).get() as Row | undefined
      const excess = Math.max(0, Number(countRow?.count ?? 0) - retention.queryRecordMaxRows)
      const toDelete = Math.min(excess, remainingBudget)
      if (toDelete > 0) {
        deleted += changedRows(prepare(
          db,
          `DELETE FROM query_records WHERE request_id IN (
             SELECT request_id FROM query_records WHERE outcome <> 'running'
             ORDER BY started_at ASC LIMIT ?
           )`
        ).run(toDelete))
      }
    }
    return deleted
  }

  function deleteHistoryRows(db: SqliteDatabase): number {
    const countRow = prepare(db, 'SELECT COUNT(*) AS count FROM search_history').get() as Row | undefined
    const excess = Math.max(0, Number(countRow?.count ?? 0) - retention.searchHistoryMaxRows)
    const toDelete = Math.min(excess, retention.maxDeleteRowsPerTable)
    if (toDelete === 0) return 0
    return changedRows(prepare(
      db,
      `DELETE FROM search_history WHERE query IN (
         SELECT query FROM search_history
         ORDER BY hit_count ASC, created_at ASC LIMIT ?
       )`
    ).run(toDelete))
  }

  async function pingDatabase(): Promise<boolean> {
    try {
      const db = await getDatabase()
      prepare(db, 'SELECT 1 AS ok').get()
      diagnostics = { ...diagnostics, reachable: true, lastPingAt: now() }
      return true
    } catch {
      diagnostics = { ...diagnostics, reachable: false, lastPingAt: now() }
      return false
    }
  }

  function cloneDiagnostics(): DatabaseDiagnostics {
    return {
      ...diagnostics,
      integrity: { ...diagnostics.integrity, messages: [...diagnostics.integrity.messages] },
      checkpoint: diagnostics.checkpoint ? { ...diagnostics.checkpoint } : null,
      maintenance: { ...diagnostics.maintenance },
    }
  }

  async function getDatabaseDiagnostics(): Promise<DatabaseDiagnostics> {
    await getDatabase()
    return cloneDiagnostics()
  }

  async function runDatabaseMaintenance(
    maintenanceOptions: DatabaseMaintenanceOptions = {}
  ): Promise<DatabaseDiagnostics> {
    const db = await getDatabase()
    let deletedTelemetryRows = 0
    let deletedQueryRows = 0
    let deletedHistoryRows = 0

    db.exec('BEGIN IMMEDIATE;')
    try {
      deletedTelemetryRows = deleteTelemetryRows(db)
      deletedQueryRows = deleteQueryRows(db)
      deletedHistoryRows = deleteHistoryRows(db)
      db.exec('COMMIT;')
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }

    const shouldOptimize = maintenanceOptions.optimize ?? true
    if (shouldOptimize) db.exec('PRAGMA optimize;')

    const checkpointMode = maintenanceOptions.checkpointMode ?? 'PASSIVE'
    const checkpointRow = prepare(db, `PRAGMA wal_checkpoint(${checkpointMode})`).get() as Row | undefined
    diagnostics.checkpoint = {
      mode: checkpointMode,
      busy: Number(checkpointRow?.busy ?? 0),
      logFrames: Number(checkpointRow?.log ?? 0),
      checkpointedFrames: Number(checkpointRow?.checkpointed ?? 0),
      checkedAt: now(),
    }

    const integrityCheck = maintenanceOptions.integrityCheck ?? 'quick'
    if (integrityCheck !== 'none') diagnostics.integrity = runIntegrityCheckRaw(db, integrityCheck)

    diagnostics.maintenance = {
      lastRunAt: now(),
      lastOptimizeAt: shouldOptimize ? now() : diagnostics.maintenance.lastOptimizeAt,
      deletedTelemetryRows,
      deletedQueryRows,
      deletedHistoryRows,
    }
    diagnostics.lastPingAt = now()
    diagnostics.reachable = true
    refreshPragmaDiagnostics(db)
    return cloneDiagnostics()
  }

  return {
    path,
    close,
    loadKnowledgeSnapshot,
    loadKnowledgeResources,
    saveKnowledgeResources,
    replaceKnowledgeSnapshot,
    clearKnowledgeSnapshot,
    listSearchHistory,
    upsertSearchHistory,
    deleteSearchHistory,
    clearSearchHistory,
    listLegacyCollections,
    getHandle,
    getSharedSession,
    getSharedSessionRecord,
    compareAndSwapSharedSession,
    saveSharedSessionIfRevision,
    clearSharedSessionIfRevision,
    saveSharedSession,
    clearSharedSession,
    beginQueryRecord,
    completeQueryRecord,
    getQueryRecord,
    listQueryRecords,
    clearQueryRecords,
    upsertBrowserHistory,
    searchBrowserHistory,
    getBrowserHistoryStatus,
    clearBrowserHistory,
    recordTelemetry,
    clearTelemetry,
    getTelemetrySummary,
    pingDatabase,
    getDatabaseDiagnostics,
    runDatabaseMaintenance,
  }
}

export type DatabaseService = ReturnType<typeof createDatabaseService>

const defaultDatabaseService = createDatabaseService({ path: DEFAULT_DATABASE_PATH })

export const loadKnowledgeSnapshot = defaultDatabaseService.loadKnowledgeSnapshot
export const loadKnowledgeResources = defaultDatabaseService.loadKnowledgeResources
export const saveKnowledgeResources = defaultDatabaseService.saveKnowledgeResources
export const replaceKnowledgeSnapshot = defaultDatabaseService.replaceKnowledgeSnapshot
export const clearKnowledgeSnapshot = defaultDatabaseService.clearKnowledgeSnapshot
export const listSearchHistory = defaultDatabaseService.listSearchHistory
export const upsertSearchHistory = defaultDatabaseService.upsertSearchHistory
export const deleteSearchHistory = defaultDatabaseService.deleteSearchHistory
export const clearSearchHistory = defaultDatabaseService.clearSearchHistory
export const listLegacyCollections = defaultDatabaseService.listLegacyCollections
export const getDatabaseHandle = defaultDatabaseService.getHandle
export const getSharedSession = defaultDatabaseService.getSharedSession
export const getSharedSessionRecord = defaultDatabaseService.getSharedSessionRecord
export const compareAndSwapSharedSession = defaultDatabaseService.compareAndSwapSharedSession
export const saveSharedSessionIfRevision = defaultDatabaseService.saveSharedSessionIfRevision
export const clearSharedSessionIfRevision = defaultDatabaseService.clearSharedSessionIfRevision
export const saveSharedSession = defaultDatabaseService.saveSharedSession
export const clearSharedSession = defaultDatabaseService.clearSharedSession
export const beginQueryRecord = defaultDatabaseService.beginQueryRecord
export const completeQueryRecord = defaultDatabaseService.completeQueryRecord
export const getQueryRecord = defaultDatabaseService.getQueryRecord
export const listQueryRecords = defaultDatabaseService.listQueryRecords
export const clearQueryRecords = defaultDatabaseService.clearQueryRecords
export const upsertBrowserHistory = defaultDatabaseService.upsertBrowserHistory
export const searchBrowserHistory = defaultDatabaseService.searchBrowserHistory
export const getBrowserHistoryStatus = defaultDatabaseService.getBrowserHistoryStatus
export const clearBrowserHistory = defaultDatabaseService.clearBrowserHistory
export const recordTelemetry = defaultDatabaseService.recordTelemetry
export const clearTelemetry = defaultDatabaseService.clearTelemetry
export const getTelemetrySummary = defaultDatabaseService.getTelemetrySummary
export const pingDatabase = defaultDatabaseService.pingDatabase
export const getDatabaseDiagnostics = defaultDatabaseService.getDatabaseDiagnostics
export const runDatabaseMaintenance = defaultDatabaseService.runDatabaseMaintenance

export const databasePath = DEFAULT_DATABASE_PATH
