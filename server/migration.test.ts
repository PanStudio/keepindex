import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { LATEST_SCHEMA_VERSION, createDatabaseService } from './database'
import { createLibraryService } from './library'
import { LocalIndexStore } from './local-index'

/**
 * Builds a database exactly as v1.1 (schema 6) left it: the original tables,
 * saved answers in `collections`, and knowledge chunks without FTS columns.
 */
function createSchemaSixDatabase(path: string): void {
  const db = new Database(path, { create: true })
  db.exec(`
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE knowledge_chunks (
      id TEXT PRIMARY KEY, file_path TEXT NOT NULL, file_name TEXT NOT NULL, content TEXT NOT NULL,
      start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, indexed_at INTEGER NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX idx_knowledge_file_path ON knowledge_chunks(file_path);
    CREATE TABLE search_history (query TEXT PRIMARY KEY COLLATE NOCASE, mode TEXT NOT NULL, focus TEXT NOT NULL, created_at INTEGER NOT NULL, hit_count INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE collections (
      id TEXT PRIMARY KEY, query TEXT NOT NULL, answer TEXT NOT NULL, sources_json TEXT NOT NULL,
      local_sources_json TEXT, research_plan_json TEXT, mode TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE shared_sessions (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE search_telemetry (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, query TEXT NOT NULL, focus TEXT, result_count INTEGER NOT NULL DEFAULT 0, source_count INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL, success INTEGER NOT NULL, error TEXT, metadata_json TEXT, created_at INTEGER NOT NULL, request_id TEXT);
    CREATE TABLE query_records (
      request_id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, query TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('search', 'ai', 'chat', 'research')), focus TEXT NOT NULL,
      requested_model TEXT, actual_model TEXT, answer_text TEXT NOT NULL DEFAULT '',
      source_pack_json TEXT NOT NULL DEFAULT '{"web":[],"local":[]}', citation_ids_json TEXT NOT NULL DEFAULT '[]',
      grounding_json TEXT, prompt_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER, token_counts_estimated INTEGER,
      generation_ms INTEGER, time_to_first_token_ms INTEGER, tokens_per_second REAL, end_to_end_ms INTEGER,
      source_count INTEGER NOT NULL DEFAULT 0, candidate_source_count INTEGER, degraded INTEGER NOT NULL DEFAULT 0,
      outcome TEXT NOT NULL CHECK (outcome IN ('running', 'succeeded', 'no_evidence', 'failed', 'aborted', 'interrupted')),
      error TEXT, started_at INTEGER NOT NULL, completed_at INTEGER, updated_at INTEGER NOT NULL,
      retrieval_diagnostics_json TEXT, execution_trace_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE browser_history (id INTEGER PRIMARY KEY AUTOINCREMENT, source_key TEXT NOT NULL UNIQUE, browser TEXT NOT NULL, profile TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL, visit_count INTEGER NOT NULL DEFAULT 0, typed_count INTEGER NOT NULL DEFAULT 0, last_visited_at INTEGER NOT NULL DEFAULT 0, imported_at INTEGER NOT NULL);
    CREATE VIRTUAL TABLE browser_history_fts USING fts5(title, url, content='browser_history', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
    PRAGMA user_version = 6;
  `)
  const insertCollection = db.prepare(`INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  insertCollection.run('c-answer', 'What is the Kestrel retention policy?', 'Archives are kept for 37 days [1].',
    JSON.stringify([{ title: 'Kestrel policy', url: 'https://example.org/kestrel', snippet: 'kept for 37 days' }]),
    JSON.stringify([{ filePath: '/home/user/vault/kestrel.md', fileName: 'kestrel.md', content: 'Encryption is mandatory.', startLine: 1, endLine: 3 }]),
    null, 'ai', 1_780_000_000_000)
  insertCollection.run('c-research', 'Compare retention policies', '# Report\n\nPolicy A differs from B [1].',
    JSON.stringify([{ title: 'A', url: 'https://a.example', snippet: 'A text' }]), null,
    JSON.stringify(['What does A say?', 'What does B say?']), 'research', 1_780_000_100_000)
  insertCollection.run('c-search', 'orchard gateway', '# Search snapshot: orchard gateway',
    JSON.stringify([{ kind: 'note', title: 'orchard.md', url: '', snippet: 'port 7431', filePath: '/home/user/vault/orchard.md', startLine: 1, endLine: 2 }]), null, null, 'search', 1_780_000_200_000)
  const insertChunk = db.prepare('INSERT INTO knowledge_chunks VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (let index = 0; index < 12; index++) {
    insertChunk.run(`chunk-${index}`, `/home/user/vault/note-${index}.md`, `note-${index}.md`, `legacy chunk ${index} kestrel retention`, 1, 2, 1, JSON.stringify({ sourceKind: 'note', extension: '.md' }))
  }
  db.prepare("INSERT INTO app_meta VALUES ('knowledge_resources', ?, 1)").run(JSON.stringify([{ id: 'vault', path: '/home/user/vault', label: 'vault', kind: 'obsidian', indexedAt: 1, latestModifiedAt: 0, fileCount: 12, chunkCount: 12, indexedBytes: 100, capped: false, skippedLargeFiles: 0, skippedSensitiveFiles: 0, skippedUnreadableFiles: 0 }]))
  db.prepare("INSERT INTO search_history VALUES ('kestrel', 'ai', 'all', 1, 3)").run()
  db.close()
}

describe('schema 6 to 8 upgrade', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keepindex-migration-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('writes a private backup, preserves legacy rows, converts saves, and backfills the index', async () => {
    const path = join(directory, 'keepindex.sqlite')
    createSchemaSixDatabase(path)
    const service = createDatabaseService({ path })
    const diagnostics = await service.getDatabaseDiagnostics()
    expect(diagnostics.schemaVersion).toBe(LATEST_SCHEMA_VERSION)

    const backups = await readdir(join(directory, 'backups'))
    expect(backups).toHaveLength(1)
    const backup = JSON.parse(await readFile(join(directory, 'backups', backups[0]), 'utf8'))
    expect(backup.fromSchemaVersion).toBe(6)
    expect(backup.tables.collections).toHaveLength(3)
    expect(backup.tables.search_history).toHaveLength(1)
    // Derived chunks are not duplicated into the backup.
    expect(backup.tables.knowledge_chunks).toBeUndefined()

    const db = await service.getHandle()
    expect((db.query?.('SELECT COUNT(*) AS count FROM legacy_collections_v1').get() as { count: number }).count).toBe(3)

    const library = createLibraryService({ getDb: service.getHandle })
    const listed = await library.listItems({ limit: 10 })
    expect(listed.total).toBe(3)
    const research = await library.getItem('c-research')
    expect(research?.kind).toBe('research')
    expect((research?.ledger.trail as { plan: string[] }).plan).toEqual(['What does A say?', 'What does B say?'])
    const search = await library.getItem('c-search')
    expect(search?.evidence[0]?.kind).toBe('local')
    const answer = await library.getItem('c-answer')
    expect(answer?.citationMap['1']).toBe(answer?.evidence.find((item) => item.kind === 'web')?.id)
    expect(answer?.answerStatus).toBe('legacy')

    const store = new LocalIndexStore(db)
    expect(store.stats().pendingChunkCount).toBe(12)
    while (store.backfillBatch(5, () => ({ id: 'vault', obsidian: true })) > 0) { /* drain */ }
    expect(store.candidates({ optional: ['kestrel'], required: [], filter: { sourceKinds: ['note'] }, limit: 50 })).toHaveLength(12)
    await service.close()

    // Reopening is a no-op: no second backup, no duplicate conversion.
    const reopened = createDatabaseService({ path })
    await reopened.getDatabaseDiagnostics()
    expect(await readdir(join(directory, 'backups'))).toHaveLength(1)
    expect((await createLibraryService({ getDb: reopened.getHandle }).listItems()).total).toBe(3)
    await reopened.close()
  })

  it('refuses a database from a newer release instead of downgrading it', async () => {
    const path = join(directory, 'future.sqlite')
    const db = new Database(path, { create: true })
    db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1};`)
    db.close()
    const service = createDatabaseService({ path })
    await expect(service.getDatabaseDiagnostics()).rejects.toThrow('newer than supported')
  })

  it('rolls back a failed migration and leaves the previous schema usable', async () => {
    const path = join(directory, 'broken.sqlite')
    createSchemaSixDatabase(path)
    // A pre-existing object with a conflicting definition makes v8 fail midway.
    const db = new Database(path)
    db.exec('CREATE TABLE library_items (id TEXT PRIMARY KEY);')
    db.close()
    const service = createDatabaseService({ path })
    await expect(service.getDatabaseDiagnostics()).rejects.toThrow()
    const check = new Database(path, { readonly: true })
    expect((check.query('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(6)
    expect((check.query('SELECT COUNT(*) AS count FROM collections').get() as { count: number }).count).toBe(3)
    check.close()
  })
})
