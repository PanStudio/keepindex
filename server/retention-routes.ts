import type { Hono, Context } from 'hono'
import type { SqliteDatabase } from './database'
import { permitsLocalApiRequest } from './local-service-policy'
import {
  applyRetention,
  describeRecordClasses,
  inspectPrivacy,
  loadRetentionPolicy,
  redactDiagnostics,
  saveRetentionPolicy,
  type RetentionPolicy,
} from './retention'

export type RetentionRouteDeps = {
  getDb: () => Promise<SqliteDatabase> | SqliteDatabase
}

function requireLocalOrigin(c: Context): Response | null {
  if (!permitsLocalApiRequest(c.req.raw)) {
    return c.json({ error: 'KeepIndex is available only from its local application on this computer.' }, 403)
  }
  return null
}

export function startRetentionScheduler(
  getDb: () => Promise<SqliteDatabase> | SqliteDatabase,
  intervalMs = 3600_000
): { stop: () => void } {
  const timer = setInterval(async () => {
    try {
      const db = await getDb()
      const policy = loadRetentionPolicy(db)
      applyRetention(db, policy)
    } catch (err) {
      console.error('[retention-scheduler] failed to apply retention:', err)
    }
  }, intervalMs)

  if (typeof timer.unref === 'function') {
    timer.unref()
  }

  return {
    stop: () => clearInterval(timer),
  }
}

export function registerRetentionRoutes(app: Hono, deps: RetentionRouteDeps): void {
  // Start hourly scheduler with unref'd timer
  startRetentionScheduler(deps.getDb)

  app.get('/api/privacy/policy', async (c) => {
    const db = await deps.getDb()
    const policy = loadRetentionPolicy(db)
    const descriptions = describeRecordClasses()
    return c.json({ policy, descriptions })
  })

  app.put('/api/privacy/policy', async (c) => {
    const forbidden = requireLocalOrigin(c)
    if (forbidden) return forbidden

    const body = (await c.req.json().catch(() => null)) as Partial<RetentionPolicy> | null
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Invalid policy payload' }, 400)
    }

    const db = await deps.getDb()
    const updated = saveRetentionPolicy(db, body)
    return c.json({ policy: updated })
  })

  app.get('/api/privacy/inspect', async (c) => {
    const db = await deps.getDb()
    const inspection = await inspectPrivacy(db)
    return c.json(inspection)
  })

  app.post('/api/privacy/apply', async (c) => {
    const forbidden = requireLocalOrigin(c)
    if (forbidden) return forbidden

    const db = await deps.getDb()
    const policy = loadRetentionPolicy(db)
    const result = applyRetention(db, policy)
    return c.json({ applied: true, result })
  })

  app.delete('/api/privacy/history', async (c) => {
    const forbidden = requireLocalOrigin(c)
    if (forbidden) return forbidden

    if (c.req.query('confirm') !== '1') {
      return c.json({ error: 'Add ?confirm=1 to confirm deletion of query and search history.' }, 400)
    }

    const db = await deps.getDb()
    let queryRecords = 0
    let searchHistory = 0

    try {
      if (db.prepare) {
        const r1 = db.prepare('DELETE FROM query_records;').run() as { changes?: number | bigint } | undefined
        queryRecords = Number(r1?.changes ?? 0)
        const r2 = db.prepare('DELETE FROM search_history;').run() as { changes?: number | bigint } | undefined
        searchHistory = Number(r2?.changes ?? 0)
      }
    } catch (err) {
      console.error('[retention-routes] DELETE history failed:', err)
      return c.json({ error: 'Failed to delete history' }, 500)
    }

    return c.json({ cleared: true, deleted: { queryRecords, searchHistory } })
  })

  app.delete('/api/privacy/diagnostics', async (c) => {
    const forbidden = requireLocalOrigin(c)
    if (forbidden) return forbidden

    if (c.req.query('confirm') !== '1') {
      return c.json({ error: 'Add ?confirm=1 to confirm clearing operational diagnostics.' }, 400)
    }

    const db = await deps.getDb()
    let blanked = 0
    let deletedTelemetry = 0

    try {
      if (db.prepare) {
        const r1 = db.prepare(`
          UPDATE query_records
          SET retrieval_diagnostics_json = NULL, execution_trace_json = '[]'
          WHERE retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]');
        `).run() as { changes?: number | bigint } | undefined
        blanked = Number(r1?.changes ?? 0)

        const r2 = db.prepare('DELETE FROM search_telemetry;').run() as { changes?: number | bigint } | undefined
        deletedTelemetry = Number(r2?.changes ?? 0)
      }
    } catch (err) {
      console.error('[retention-routes] DELETE diagnostics failed:', err)
      return c.json({ error: 'Failed to delete diagnostics' }, 500)
    }

    return c.json({ cleared: true, blanked, deletedTelemetry })
  })

  app.get('/api/privacy/export', async (c) => {
    const recordClass = c.req.query('class')
    if (recordClass !== 'history' && recordClass !== 'diagnostics') {
      return c.json({ error: 'Query parameter "class" must be "history" or "diagnostics"' }, 400)
    }

    const db = await deps.getDb()

    if (recordClass === 'history') {
      let queryRecords: unknown[] = []
      let searchHistory: unknown[] = []

      try {
        if (db.prepare) {
          const rows1 = db.prepare(`
            SELECT request_id, endpoint, query, mode, focus, requested_model, actual_model,
                   answer_text, source_pack_json, started_at, completed_at
            FROM query_records
            ORDER BY started_at DESC;
          `).all() as Record<string, unknown>[]
          queryRecords = rows1.map((row) => {
            let sourcePack = null
            if (typeof row.source_pack_json === 'string') {
              try { sourcePack = JSON.parse(row.source_pack_json) } catch {}
            }
            return {
              requestId: row.request_id,
              endpoint: row.endpoint,
              query: row.query,
              mode: row.mode,
              focus: row.focus,
              requestedModel: row.requested_model,
              actualModel: row.actual_model,
              answerText: row.answer_text,
              sourcePack,
              startedAt: row.started_at,
              completedAt: row.completed_at,
            }
          })

          const rows2 = db.prepare(`
            SELECT query, mode, focus, created_at, hit_count
            FROM search_history
            ORDER BY created_at DESC;
          `).all() as Record<string, unknown>[]
          searchHistory = rows2.map((row) => ({
            query: row.query,
            mode: row.mode,
            focus: row.focus,
            createdAt: row.created_at,
            hitCount: row.hit_count,
          }))
        }
      } catch (err) {
        console.error('[retention-routes] export history failed:', err)
        return c.json({ error: 'Export failed' }, 500)
      }

      const exportPayload = {
        version: 1,
        exportedAt: Date.now(),
        class: 'history',
        queryRecords,
        searchHistory,
      }

      const sanitized = redactDiagnostics(exportPayload)
      return c.json(sanitized, 200, {
        'Content-Disposition': 'attachment; filename="keepindex-history-export.json"',
      })
    }

    // Diagnostics export
    let queryDiagnostics: unknown[] = []
    let telemetry: unknown[] = []

    try {
      if (db.prepare) {
        const rows1 = db.prepare(`
          SELECT request_id, query, mode, started_at, completed_at,
                 retrieval_diagnostics_json, execution_trace_json
          FROM query_records
          WHERE retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]')
          ORDER BY started_at DESC;
        `).all() as Record<string, unknown>[]
        queryDiagnostics = rows1.map((row) => {
          let retrievalDiagnostics = null
          let executionTrace = null
          if (typeof row.retrieval_diagnostics_json === 'string') {
            try { retrievalDiagnostics = JSON.parse(row.retrieval_diagnostics_json) } catch {}
          }
          if (typeof row.execution_trace_json === 'string') {
            try { executionTrace = JSON.parse(row.execution_trace_json) } catch {}
          }
          return {
            requestId: row.request_id,
            query: row.query,
            mode: row.mode,
            startedAt: row.started_at,
            completedAt: row.completed_at,
            retrievalDiagnostics,
            executionTrace,
          }
        })

        const rows2 = db.prepare(`
          SELECT id, kind, request_id, query, focus, result_count, source_count,
                 latency_ms, success, error, metadata_json, created_at
          FROM search_telemetry
          ORDER BY created_at DESC;
        `).all() as Record<string, unknown>[]
        telemetry = rows2.map((row) => {
          let metadata = null
          if (typeof row.metadata_json === 'string') {
            try { metadata = JSON.parse(row.metadata_json) } catch {}
          }
          return {
            id: row.id,
            kind: row.kind,
            requestId: row.request_id,
            query: row.query,
            focus: row.focus,
            resultCount: row.result_count,
            sourceCount: row.source_count,
            latencyMs: row.latency_ms,
            success: Boolean(row.success),
            error: row.error,
            metadata,
            createdAt: row.created_at,
          }
        })
      }
    } catch (err) {
      console.error('[retention-routes] export diagnostics failed:', err)
      return c.json({ error: 'Export failed' }, 500)
    }

    const exportPayload = {
      version: 1,
      exportedAt: Date.now(),
      class: 'diagnostics',
      queryDiagnostics,
      telemetry,
    }

    const sanitized = redactDiagnostics(exportPayload)
    return c.json(sanitized, 200, {
      'Content-Disposition': 'attachment; filename="keepindex-diagnostics-export.json"',
    })
  })
}
