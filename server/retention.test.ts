import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_RETENTION_POLICY,
  applyRetention,
  describeRecordClasses,
  ensureSettingsTable,
  inspectPrivacy,
  loadRetentionPolicy,
  redactDiagnostics,
  saveRetentionPolicy,
} from './retention'

describe('retention and privacy', () => {
  let tmpDir: string
  let db: Database

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'keepindex-retention-test-'))
    db = new Database(join(tmpDir, 'test.sqlite'), { create: true })
    ensureSettingsTable(db)

    // Create minimal schema for tables accessed by retention
    db.exec(`
      CREATE TABLE IF NOT EXISTS query_records (
        request_id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL,
        query TEXT NOT NULL,
        mode TEXT NOT NULL,
        focus TEXT NOT NULL,
        requested_model TEXT,
        actual_model TEXT,
        answer_text TEXT NOT NULL DEFAULT '',
        source_pack_json TEXT NOT NULL DEFAULT '{"web":[],"local":[]}',
        citation_ids_json TEXT NOT NULL DEFAULT '[]',
        grounding_json TEXT,
        retrieval_diagnostics_json TEXT,
        execution_trace_json TEXT NOT NULL DEFAULT '[]',
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_history (
        query TEXT PRIMARY KEY COLLATE NOCASE,
        mode TEXT NOT NULL,
        focus TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        hit_count INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS search_telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        request_id TEXT,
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

      CREATE TABLE IF NOT EXISTS library_items (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'answer',
        title TEXT NOT NULL,
        markdown TEXT NOT NULL,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
  })

  afterEach(async () => {
    db.close()
    await rm(tmpDir, { recursive: true, force: true })
  })

  describe('policy persistence', () => {
    it('returns default policy when no record is stored', () => {
      const policy = loadRetentionPolicy(db)
      expect(policy).toEqual(DEFAULT_RETENTION_POLICY)
      expect(policy.history.enabled).toBe(true)
      expect(policy.history.retainDays).toBe(90)
      expect(policy.diagnostics.retainDays).toBe(14)
      expect(policy.diagnostics.maxRecords).toBe(2000)
      expect(policy.suggestions.personalizedFromSaved).toBe(true)
    })

    it('saves and reloads a partial policy patch', () => {
      const updated = saveRetentionPolicy(db, {
        history: { enabled: true, retainDays: 30, storeAnswerText: false },
        diagnostics: { enabled: true, retainDays: 7, maxRecords: 500 },
      })
      expect(updated.history.retainDays).toBe(30)
      expect(updated.history.storeAnswerText).toBe(false)
      expect(updated.diagnostics.retainDays).toBe(7)
      expect(updated.diagnostics.maxRecords).toBe(500)
      expect(updated.suggestions.personalizedFromSaved).toBe(true)

      const reloaded = loadRetentionPolicy(db)
      expect(reloaded).toEqual(updated)
    })
  })

  describe('redactDiagnostics', () => {
    it('strips keys matching /key|token|secret|authorization/i', () => {
      const input = {
        query: 'how to configure llama',
        apiKey: 'secret-12345',
        bearerToken: 'token-abc',
        client_secret: 'top-secret',
        authorization_header: 'Bearer xyz',
        safeKeyProperty: undefined, // also contains key
        unrelated: {
          tokenCount: 42, // "tokenCount" contains "token", stripped
          promptCount: 10,
          model: 'llama-3.2-3b',
        },
      }

      const redacted = redactDiagnostics(input) as Record<string, unknown>
      expect(redacted.query).toBe('how to configure llama')
      expect('apiKey' in redacted).toBe(false)
      expect('bearerToken' in redacted).toBe(false)
      expect('client_secret' in redacted).toBe(false)
      expect('authorization_header' in redacted).toBe(false)
      expect('safeKeyProperty' in redacted).toBe(false)
      expect((redacted.unrelated as Record<string, unknown>).model).toBe('llama-3.2-3b')
      expect((redacted.unrelated as Record<string, unknown>).promptCount).toBe(10)
      expect('tokenCount' in (redacted.unrelated as Record<string, unknown>)).toBe(false)
    })

    it('strips URL query string parameters matching sensitive names', () => {
      const input = {
        endpoint: 'https://api.example.com/search?q=wal+checkpoint&api_key=my-key&format=json&token=xyz',
        relative: '/v1/search?secret=123&user=alice',
      }

      const redacted = redactDiagnostics(input) as Record<string, string>
      expect(redacted.endpoint).toBe('https://api.example.com/search?q=wal+checkpoint&format=json')
      expect(redacted.relative).toBe('/v1/search?user=alice')
    })

    it('handles nested structures, arrays, and circular references safely', () => {
      const circular: Record<string, unknown> = {
        name: 'trace',
        items: [
          { secret_id: 'bad', label: 'good' },
          'https://provider.example/query?auth_token=supersecret&query=test',
        ],
      }
      circular.self = circular

      const result = redactDiagnostics(circular) as Record<string, unknown>
      expect(result.name).toBe('trace')
      const items = result.items as unknown[]
      expect(items[0]).toEqual({ label: 'good' })
      expect(items[1]).toBe('https://provider.example/query?query=test')
      expect(result.self).toBe('[Circular]')
    })
  })

  describe('applyRetention', () => {
    it('deletes expired history rows and blanks diagnostics while keeping recent history row', () => {
      const now = 1_700_000_000_000
      const dayMs = 86_400_000

      // Row 1: 10 days old (within 90-day history and 14-day diagnostics)
      // Row 2: 30 days old (within 90-day history, EXPIRED diagnostics)
      // Row 3: 100 days old (EXPIRED history and diagnostics)
      const insertQuery = db.prepare(`
        INSERT INTO query_records (
          request_id, endpoint, query, mode, focus, answer_text,
          retrieval_diagnostics_json, execution_trace_json, started_at, completed_at, updated_at
        ) VALUES (?, '/api/search', ?, 'search', 'all', ?, ?, ?, ?, ?, ?);
      `)

      insertQuery.run(
        'req-recent', 'recent query', 'recent answer',
        JSON.stringify({ plan: 'web' }), JSON.stringify([{ phase: 'search' }]),
        now - 10 * dayMs, now - 10 * dayMs, now - 10 * dayMs
      )

      insertQuery.run(
        'req-mid', 'mid query', 'mid answer',
        JSON.stringify({ plan: 'web' }), JSON.stringify([{ phase: 'search' }]),
        now - 30 * dayMs, now - 30 * dayMs, now - 30 * dayMs
      )

      insertQuery.run(
        'req-old', 'old query', 'old answer',
        JSON.stringify({ plan: 'web' }), JSON.stringify([{ phase: 'search' }]),
        now - 100 * dayMs, now - 100 * dayMs, now - 100 * dayMs
      )

      const insertHistory = db.prepare(`
        INSERT INTO search_history (query, mode, focus, created_at, hit_count)
        VALUES (?, 'search', 'all', ?, 1);
      `)
      insertHistory.run('recent history', now - 10 * dayMs)
      insertHistory.run('old history', now - 100 * dayMs)

      const policy = {
        history: { enabled: true, retainDays: 90, storeAnswerText: true },
        diagnostics: { enabled: true, retainDays: 14, maxRecords: 2000 },
        suggestions: { personalizedFromSaved: true },
      }

      const result = applyRetention(db, policy, now)

      expect(result.deletedQueryRecords).toBe(1) // req-old deleted
      expect(result.deletedSearchHistory).toBe(1) // old history deleted
      expect(result.blankedDiagnosticsRecords).toBeGreaterThanOrEqual(1) // req-mid diagnostics blanked

      // Verify req-recent has intact history and diagnostics
      const rowRecent = db.prepare('SELECT * FROM query_records WHERE request_id = ?').get('req-recent') as Record<string, unknown>
      expect(rowRecent).toBeDefined()
      expect(rowRecent.query).toBe('recent query')
      expect(rowRecent.answer_text).toBe('recent answer')
      expect(rowRecent.retrieval_diagnostics_json).not.toBeNull()
      expect(rowRecent.execution_trace_json).not.toBe('[]')

      // Verify req-mid history is kept, but diagnostics are blanked
      const rowMid = db.prepare('SELECT * FROM query_records WHERE request_id = ?').get('req-mid') as Record<string, unknown>
      expect(rowMid).toBeDefined()
      expect(rowMid.query).toBe('mid query')
      expect(rowMid.answer_text).toBe('mid answer')
      expect(rowMid.retrieval_diagnostics_json).toBeNull()
      expect(rowMid.execution_trace_json).toBe('[]')

      // Verify req-old is completely gone
      const rowOld = db.prepare('SELECT * FROM query_records WHERE request_id = ?').get('req-old')
      expect(rowOld).toBeNull()
    })

    it('enforces maxRecords cap on diagnostics', () => {
      const now = 1_700_000_000_000
      const insertQuery = db.prepare(`
        INSERT INTO query_records (
          request_id, endpoint, query, mode, focus, answer_text,
          retrieval_diagnostics_json, execution_trace_json, started_at, completed_at, updated_at
        ) VALUES (?, '/api/search', ?, 'search', 'all', 'ans', '{"diag":1}', '[{"trace":1}]', ?, ?, ?);
      `)

      for (let i = 0; i < 10; i++) {
        insertQuery.run(`req-${i}`, `query ${i}`, now - i * 1000, now - i * 1000, now - i * 1000)
      }

      const policy = {
        history: { enabled: true, retainDays: 90, storeAnswerText: true },
        diagnostics: { enabled: true, retainDays: 90, maxRecords: 3 },
        suggestions: { personalizedFromSaved: true },
      }

      applyRetention(db, policy, now)

      // Only newest 3 (req-0, req-1, req-2) should retain diagnostics
      const retained = db.prepare(`
        SELECT request_id FROM query_records
        WHERE retrieval_diagnostics_json IS NOT NULL
        ORDER BY started_at DESC;
      `).all() as { request_id: string }[]

      expect(retained.map((r) => r.request_id)).toEqual(['req-0', 'req-1', 'req-2'])
    })

    it('blanks answer_text when storeAnswerText is false', () => {
      const now = 1_700_000_000_000
      db.prepare(`
        INSERT INTO query_records (
          request_id, endpoint, query, mode, focus, answer_text,
          started_at, completed_at, updated_at
        ) VALUES ('req-1', '/api/search', 'q', 'search', 'all', 'answer to clear', ?, ?, ?);
      `).run(now, now, now)

      const policy = {
        history: { enabled: true, retainDays: 90, storeAnswerText: false },
        diagnostics: { enabled: true, retainDays: 14, maxRecords: 2000 },
        suggestions: { personalizedFromSaved: true },
      }

      applyRetention(db, policy, now)

      const row = db.prepare('SELECT answer_text FROM query_records WHERE request_id = ?').get('req-1') as { answer_text: string }
      expect(row.answer_text).toBe('')
    })
  })

  describe('describeRecordClasses', () => {
    it('describes the four explicit record classes with user-facing explanations', () => {
      const descriptions = describeRecordClasses()
      const classes = Object.keys(descriptions)
      expect(classes.sort()).toEqual(['diagnostics', 'history', 'preferences', 'saved'])

      for (const cls of classes as (keyof typeof descriptions)[]) {
        const d = descriptions[cls]
        expect(d.id).toBe(cls)
        expect(d.name.length).toBeGreaterThan(0)
        expect(d.location.length).toBeGreaterThan(0)
        expect(d.whatItHolds.length).toBeGreaterThan(0)
        expect(d.deletionSemantics.length).toBeGreaterThan(0)
        // Ensure no "[noun] - [clause]" dash sentences
        expect(d.deletionSemantics).not.toMatch(/\w+\s+[-—]\s+\w+/)
      }
    })
  })

  describe('inspectPrivacy', () => {
    it('returns counts and sizes per class', async () => {
      const now = Date.now()
      db.prepare(`
        INSERT INTO library_items (id, title, markdown, note, status, created_at, updated_at)
        VALUES ('item-1', 'Title', 'Markdown body', 'Note text', 'active', ?, ?);
      `).run(now - 5000, now)

      db.prepare(`
        INSERT INTO query_records (request_id, endpoint, query, mode, focus, answer_text, started_at, completed_at, updated_at)
        VALUES ('req-1', '/api/search', 'q1', 'search', 'all', 'ans1', ?, ?, ?);
      `).run(now - 1000, now - 1000, now - 1000)

      const inspection = await inspectPrivacy(db)
      expect(inspection.classes.saved.count).toBe(1)
      expect(inspection.classes.saved.sizeBytes).toBeGreaterThan(0)
      expect(inspection.classes.history.count).toBe(1)
      expect(inspection.classes.history.sizeBytes).toBeGreaterThan(0)
      expect(inspection.policy.history.enabled).toBe(true)
    })
  })

  describe('HTTP retention routes', () => {
    let app: import('hono').Hono

    beforeEach(async () => {
      const { Hono } = await import('hono')
      const { registerRetentionRoutes } = await import('./retention-routes')
      app = new Hono()
      registerRetentionRoutes(app, { getDb: () => db })
    })

    it('GET /api/privacy/policy returns policy and record class descriptions', async () => {
      const res = await app.request('/api/privacy/policy')
      expect(res.status).toBe(200)
      const data = await res.json() as { policy: typeof DEFAULT_RETENTION_POLICY; descriptions: Record<string, unknown> }
      expect(data.policy.history.enabled).toBe(true)
      expect(data.descriptions.saved).toBeDefined()
      expect(data.descriptions.history).toBeDefined()
    })

    it('PUT /api/privacy/policy saves changes and rejects cross-site origin', async () => {
      // Forbidden on cross-site origin
      const crossSiteRes = await app.request('http://localhost/api/privacy/policy', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.attacker.com',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({ history: { retainDays: 45 } }),
      })
      expect(crossSiteRes.status).toBe(403)

      // Allowed local request
      const okRes = await app.request('http://localhost/api/privacy/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history: { retainDays: 45 } }),
      })
      expect(okRes.status).toBe(200)
      const data = await okRes.json() as { policy: { history: { retainDays: number } } }
      expect(data.policy.history.retainDays).toBe(45)
    })

    it('POST /api/privacy/apply applies policy immediately', async () => {
      const res = await app.request('http://localhost/api/privacy/apply', {
        method: 'POST',
      })
      expect(res.status).toBe(200)
      const data = await res.json() as { applied: boolean; result: unknown }
      expect(data.applied).toBe(true)
      expect(data.result).toBeDefined()
    })

    it('DELETE /api/privacy/history requires confirm=1 and clears rows', async () => {
      // Missing confirmation
      const unconfirmed = await app.request('http://localhost/api/privacy/history', { method: 'DELETE' })
      expect(unconfirmed.status).toBe(400)

      db.prepare(`
        INSERT INTO query_records (request_id, endpoint, query, mode, focus, started_at, completed_at, updated_at)
        VALUES ('req-del', '/api/search', 'to-delete', 'search', 'all', 1, 1, 1);
      `).run()

      const confirmed = await app.request('http://localhost/api/privacy/history?confirm=1', { method: 'DELETE' })
      expect(confirmed.status).toBe(200)
      const body = await confirmed.json() as { cleared: boolean; deleted: { queryRecords: number } }
      expect(body.cleared).toBe(true)
      expect(body.deleted.queryRecords).toBe(1)
    })

    it('DELETE /api/privacy/diagnostics requires confirm=1 and zeroes diagnostics', async () => {
      const unconfirmed = await app.request('http://localhost/api/privacy/diagnostics', { method: 'DELETE' })
      expect(unconfirmed.status).toBe(400)

      db.prepare(`
        INSERT INTO query_records (request_id, endpoint, query, mode, focus, retrieval_diagnostics_json, execution_trace_json, started_at, completed_at, updated_at)
        VALUES ('req-diag', '/api/search', 'q', 'search', 'all', '{"some":"diag"}', '[{"trace":1}]', 1, 1, 1);
      `).run()

      const confirmed = await app.request('http://localhost/api/privacy/diagnostics?confirm=1', { method: 'DELETE' })
      expect(confirmed.status).toBe(200)
      const body = await confirmed.json() as { cleared: boolean; blanked: number }
      expect(body.cleared).toBe(true)
      expect(body.blanked).toBe(1)

      const row = db.prepare('SELECT retrieval_diagnostics_json, execution_trace_json FROM query_records WHERE request_id = ?').get('req-diag') as Record<string, unknown>
      expect(row.retrieval_diagnostics_json).toBeNull()
      expect(row.execution_trace_json).toBe('[]')
    })

    it('GET /api/privacy/export exports redacted JSON for history and diagnostics', async () => {
      db.prepare(`
        INSERT INTO query_records (request_id, endpoint, query, mode, focus, answer_text, started_at, completed_at, updated_at)
        VALUES ('req-exp', '/api/search', 'q', 'search', 'all', 'ans', 1, 1, 1);
      `).run()

      const histRes = await app.request('/api/privacy/export?class=history')
      expect(histRes.status).toBe(200)
      expect(histRes.headers.get('content-disposition')).toContain('keepindex-history-export.json')
      const histData = await histRes.json() as { class: string; queryRecords: unknown[] }
      expect(histData.class).toBe('history')
      expect(histData.queryRecords.length).toBe(1)

      const diagRes = await app.request('/api/privacy/export?class=diagnostics')
      expect(diagRes.status).toBe(200)
      expect(diagRes.headers.get('content-disposition')).toContain('keepindex-diagnostics-export.json')
    })
  })
})
