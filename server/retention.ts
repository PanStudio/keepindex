import type { SqliteDatabase } from './database'

export type RecordClass = 'saved' | 'history' | 'diagnostics' | 'preferences'

export type RetentionPolicy = {
  history: {
    enabled: boolean
    retainDays: number | null
    storeAnswerText: boolean
  }
  diagnostics: {
    enabled: boolean
    retainDays: number
    maxRecords: number
  }
  suggestions: {
    personalizedFromSaved: boolean
  }
}

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  history: {
    enabled: true,
    retainDays: 90,
    storeAnswerText: true,
  },
  diagnostics: {
    enabled: true,
    retainDays: 14,
    maxRecords: 2000,
  },
  suggestions: {
    personalizedFromSaved: true,
  },
}

export type RecordClassDescription = {
  id: RecordClass
  name: string
  description: string
  location: string
  whatItHolds: string
  deletionSemantics: string
}

export type RetentionApplyResult = {
  deletedQueryRecords: number
  deletedSearchHistory: number
  blankedDiagnosticsRecords: number
  deletedTelemetry: number
}

export type RecordClassInspection = {
  count: number
  oldestAt: number | null
  newestAt: number | null
  sizeBytes: number
}

export type PrivacyInspectionResult = {
  classes: Record<RecordClass, RecordClassInspection>
  totalSizeBytes: number
  policy: RetentionPolicy
}

const SECRET_KEY_PATTERN = /key|token|secret|authorization/i

function sanitizeUrlString(raw: string): string {
  try {
    const url = new URL(raw)
    const hasCredentials = Boolean(url.username || url.password)
    url.username = ''
    url.password = ''
    if (url.search) {
      const toDelete: string[] = []
      for (const [key] of url.searchParams.entries()) {
        if (SECRET_KEY_PATTERN.test(key)) {
          toDelete.push(key)
        }
      }
      if (toDelete.length > 0) {
        for (const key of toDelete) {
          url.searchParams.delete(key)
        }
        return url.toString()
      }
    }
    return hasCredentials ? url.toString() : raw
  } catch {
    if (raw.includes('?') && (raw.startsWith('/') || raw.startsWith('?'))) {
      try {
        const dummy = new URL(raw, 'http://localhost')
        const toDelete: string[] = []
        for (const [key] of dummy.searchParams.entries()) {
          if (SECRET_KEY_PATTERN.test(key)) {
            toDelete.push(key)
          }
        }
        if (toDelete.length > 0) {
          for (const key of toDelete) {
            dummy.searchParams.delete(key)
          }
          return raw.startsWith('?') ? dummy.search : `${dummy.pathname}${dummy.search}`
        }
      } catch {
        return raw
      }
    }
    return raw
  }
}

/**
 * Diagnostics must exclude secrets by construction: strips any object key matching
 * /key|token|secret|authorization/i and any URL query string parameters matching that regex.
 */
export function redactDiagnostics(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) {
    return value
  }

  if (typeof value === 'string') {
    // Errors and trace details may embed headers or URLs in ordinary prose.
    return sanitizeUrlString(value)
      .replace(/\b(?:Authorization|Proxy-Authorization)\s*:\s*[^\r\n]+/gi, 'Authorization: [REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/https?:\/\/[^\s<>"']+/gi, (url) => sanitizeUrlString(url))
  }

  if (typeof value !== 'object') {
    return value
  }

  if (seen.has(value)) {
    return '[Circular]'
  }
  seen.add(value)

  if (Array.isArray(value)) {
    return value.map((item) => redactDiagnostics(item, seen))
  }

  const result: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_PATTERN.test(k) || ['__proto__', 'constructor', 'prototype'].includes(k)) {
      continue
    }
    result[k] = redactDiagnostics(v, seen)
  }
  return result
}

export function ensureSettingsTable(db: SqliteDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
}

export function loadRetentionPolicy(db: SqliteDatabase): RetentionPolicy {
  ensureSettingsTable(db)
  try {
    let row: { value: string } | undefined
    if (db.prepare) {
      row = db.prepare('SELECT value FROM settings WHERE key = ?').get('retention_policy') as { value: string } | undefined
    }
    if (!row || !row.value) {
      return {
        history: { ...DEFAULT_RETENTION_POLICY.history },
        diagnostics: { ...DEFAULT_RETENTION_POLICY.diagnostics },
        suggestions: { ...DEFAULT_RETENTION_POLICY.suggestions },
      }
    }
    const parsed = JSON.parse(row.value) as Partial<RetentionPolicy>
    const history = (parsed.history ?? {}) as Partial<RetentionPolicy['history']>
    const diagnostics = (parsed.diagnostics ?? {}) as Partial<RetentionPolicy['diagnostics']>
    const suggestions = (parsed.suggestions ?? {}) as Partial<RetentionPolicy['suggestions']>

    return {
      history: {
        enabled: typeof history.enabled === 'boolean' ? history.enabled : DEFAULT_RETENTION_POLICY.history.enabled,
        retainDays: history.retainDays === null ? null : (typeof history.retainDays === 'number' && history.retainDays >= 1 ? history.retainDays : DEFAULT_RETENTION_POLICY.history.retainDays),
        storeAnswerText: typeof history.storeAnswerText === 'boolean' ? history.storeAnswerText : DEFAULT_RETENTION_POLICY.history.storeAnswerText,
      },
      diagnostics: {
        enabled: typeof diagnostics.enabled === 'boolean' ? diagnostics.enabled : DEFAULT_RETENTION_POLICY.diagnostics.enabled,
        retainDays: typeof diagnostics.retainDays === 'number' && diagnostics.retainDays >= 1 ? diagnostics.retainDays : DEFAULT_RETENTION_POLICY.diagnostics.retainDays,
        maxRecords: typeof diagnostics.maxRecords === 'number' && diagnostics.maxRecords >= 0 ? diagnostics.maxRecords : DEFAULT_RETENTION_POLICY.diagnostics.maxRecords,
      },
      suggestions: {
        personalizedFromSaved: typeof suggestions.personalizedFromSaved === 'boolean' ? suggestions.personalizedFromSaved : DEFAULT_RETENTION_POLICY.suggestions.personalizedFromSaved,
      },
    }
  } catch {
    return {
      history: { ...DEFAULT_RETENTION_POLICY.history },
      diagnostics: { ...DEFAULT_RETENTION_POLICY.diagnostics },
      suggestions: { ...DEFAULT_RETENTION_POLICY.suggestions },
    }
  }
}

export function saveRetentionPolicy(
  db: SqliteDatabase,
  patch: Partial<RetentionPolicy>,
  now = Date.now()
): RetentionPolicy {
  ensureSettingsTable(db)
  const current = loadRetentionPolicy(db)
  const updated: RetentionPolicy = {
    history: {
      enabled: typeof patch.history?.enabled === 'boolean' ? patch.history.enabled : current.history.enabled,
      retainDays: patch.history?.retainDays === null ? null : (typeof patch.history?.retainDays === 'number' && patch.history.retainDays >= 1 ? patch.history.retainDays : current.history.retainDays),
      storeAnswerText: typeof patch.history?.storeAnswerText === 'boolean' ? patch.history.storeAnswerText : current.history.storeAnswerText,
    },
    diagnostics: {
      enabled: typeof patch.diagnostics?.enabled === 'boolean' ? patch.diagnostics.enabled : current.diagnostics.enabled,
      retainDays: typeof patch.diagnostics?.retainDays === 'number' && patch.diagnostics.retainDays >= 1 ? patch.diagnostics.retainDays : current.diagnostics.retainDays,
      maxRecords: typeof patch.diagnostics?.maxRecords === 'number' && patch.diagnostics.maxRecords >= 0 ? patch.diagnostics.maxRecords : current.diagnostics.maxRecords,
    },
    suggestions: {
      personalizedFromSaved: typeof patch.suggestions?.personalizedFromSaved === 'boolean' ? patch.suggestions.personalizedFromSaved : current.suggestions.personalizedFromSaved,
    },
  }

  if (db.prepare) {
    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run('retention_policy', JSON.stringify(updated), now)
  }

  return updated
}

function runSql(db: SqliteDatabase, sql: string, ...params: unknown[]): number {
  try {
    if (!db.prepare) return 0
    const res = db.prepare(sql).run(...(params as (string | number | null)[])) as { changes?: number | bigint } | undefined
    return Number(res?.changes ?? 0)
  } catch (err) {
    console.error('[applyRetention] query failed:', sql, err)
    return 0
  }
}

export function applyRetention(
  db: SqliteDatabase,
  policy: RetentionPolicy,
  now = Date.now()
): RetentionApplyResult {
  let deletedQueryRecords = 0
  let deletedSearchHistory = 0
  let blankedDiagnosticsRecords = 0
  let deletedTelemetry = 0

  // 1. History retention
  if (!policy.history.enabled) {
    deletedQueryRecords += runSql(db, 'DELETE FROM query_records;')
    deletedSearchHistory += runSql(db, 'DELETE FROM search_history;')
  } else {
    if (policy.history.retainDays !== null && policy.history.retainDays > 0) {
      const historyCutoff = now - policy.history.retainDays * 86_400_000
      deletedQueryRecords += runSql(db, 'DELETE FROM query_records WHERE started_at < ?;', historyCutoff)
      deletedSearchHistory += runSql(db, 'DELETE FROM search_history WHERE created_at < ?;', historyCutoff)
    }
    if (!policy.history.storeAnswerText) {
      runSql(db, "UPDATE query_records SET answer_text = '' WHERE answer_text != '';")
    }
  }

  // 2. Diagnostics retention
  if (!policy.diagnostics.enabled) {
    blankedDiagnosticsRecords += runSql(
      db,
      "UPDATE query_records SET retrieval_diagnostics_json = NULL, execution_trace_json = '[]' WHERE retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]');"
    )
    deletedTelemetry += runSql(db, 'DELETE FROM search_telemetry;')
  } else {
    if (policy.diagnostics.retainDays > 0) {
      const diagCutoff = now - policy.diagnostics.retainDays * 86_400_000
      blankedDiagnosticsRecords += runSql(
        db,
        "UPDATE query_records SET retrieval_diagnostics_json = NULL, execution_trace_json = '[]' WHERE started_at < ? AND (retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]'));",
        diagCutoff
      )
      deletedTelemetry += runSql(db, 'DELETE FROM search_telemetry WHERE created_at < ?;', diagCutoff)
    }

    if (policy.diagnostics.maxRecords >= 0) {
      blankedDiagnosticsRecords += runSql(
        db,
        `UPDATE query_records
         SET retrieval_diagnostics_json = NULL, execution_trace_json = '[]'
         WHERE request_id NOT IN (
           SELECT request_id FROM query_records
           WHERE retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]')
           ORDER BY started_at DESC
           LIMIT ?
         ) AND (retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]'));`,
        policy.diagnostics.maxRecords
      )

      deletedTelemetry += runSql(
        db,
        `DELETE FROM search_telemetry
         WHERE id NOT IN (
           SELECT id FROM search_telemetry
           ORDER BY id DESC
           LIMIT ?
         );`,
        policy.diagnostics.maxRecords
      )
    }
  }

  return {
    deletedQueryRecords,
    deletedSearchHistory,
    blankedDiagnosticsRecords,
    deletedTelemetry,
  }
}

export function describeRecordClasses(): Record<RecordClass, RecordClassDescription> {
  return {
    saved: {
      id: 'saved',
      name: 'Collections & Saved Knowledge',
      description: 'Knowledge, excerpts, notes, and citations deliberately saved by the user.',
      location: 'Local SQLite database (library_items, library_evidence, library_collections).',
      whatItHolds: 'Answers, user notes, highlighted passages, citation links, and captured evidence cards.',
      deletionSemantics: 'Items are removed only by explicit user action. Trashed items can be restored. Permanent deletion unlinks evidence and deletes records from SQLite. SQLite reuses freed database pages for subsequent writes; it does not perform forensic secure erase on SSD storage, and existing database backups or exported Markdown files remain untouched.',
    },
    history: {
      id: 'history',
      name: 'Search & Query History',
      description: 'Log of previous queries, syntheses, and retrieved source packages.',
      location: 'Local SQLite database (query_records, search_history).',
      whatItHolds: 'Search queries, synthesized answers, source packs, timing metrics, and token counts.',
      deletionSemantics: 'Automatically deleted after the configured retention window (default 90 days) or cleared explicitly with confirmation. Clearing deletes rows from the local database and frees SQLite WAL pages for reuse. Does not wipe SSD flash blocks forensically or modify external backups.',
    },
    diagnostics: {
      id: 'diagnostics',
      name: 'Operational Diagnostics & Traces',
      description: 'Per-query retrieval plans, execution phase traces, and engine health telemetry.',
      location: 'Local SQLite database (diagnostics columns in query_records, search_telemetry).',
      whatItHolds: 'Query routing diagnostics, engine response latencies, error states, and execution phase timings. Secrets and authentication tokens are redacted before persistence.',
      deletionSemantics: 'Pruned by age (default 14 days) and bounded by record count (default 2,000 entries). When diagnostics expire before query history, the diagnostic columns are blanked while keeping the user query record. Explicit clearing zeroes diagnostic columns and deletes telemetry rows, freeing pages for reuse without forensic drive erasure.',
    },
    preferences: {
      id: 'preferences',
      name: 'Settings & Preferences',
      description: 'Application configuration, search preferences, and AI endpoint selections.',
      location: 'Local SQLite database (settings, preference_records, app_meta).',
      whatItHolds: 'Retention policies, AI model selections, connection URLs, UI themes, and search focus preferences.',
      deletionSemantics: 'Preserved until explicitly modified or reset in Settings. Resetting restores built-in factory defaults. Does not touch connected local file folders or exported backups.',
    },
  }
}

export async function inspectPrivacy(db: SqliteDatabase): Promise<PrivacyInspectionResult> {
  ensureSettingsTable(db)

  function queryOne<T>(sql: string): T | undefined {
    try {
      if (!db.prepare) return undefined
      return db.prepare(sql).get() as T | undefined
    } catch {
      return undefined
    }
  }

  // 1. Saved knowledge
  const savedStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(created_at) AS oldestAt,
      MAX(updated_at) AS newestAt,
      COALESCE(SUM(LENGTH(title) + LENGTH(markdown) + LENGTH(COALESCE(note, ''))), 0) AS sizeBytes
    FROM library_items;
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  // 2. History
  const queryRecordStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(started_at) AS oldestAt,
      MAX(started_at) AS newestAt,
      COALESCE(SUM(LENGTH(query) + LENGTH(answer_text) + LENGTH(source_pack_json)), 0) AS sizeBytes
    FROM query_records;
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  const searchHistoryStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(created_at) AS oldestAt,
      MAX(created_at) AS newestAt,
      COALESCE(SUM(LENGTH(query)), 0) AS sizeBytes
    FROM search_history;
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  const historyOldestCandidates = [queryRecordStats.oldestAt, searchHistoryStats.oldestAt].filter((n): n is number => n !== null)
  const historyNewestCandidates = [queryRecordStats.newestAt, searchHistoryStats.newestAt].filter((n): n is number => n !== null)
  const historyStats: RecordClassInspection = {
    count: queryRecordStats.count + searchHistoryStats.count,
    oldestAt: historyOldestCandidates.length > 0 ? Math.min(...historyOldestCandidates) : null,
    newestAt: historyNewestCandidates.length > 0 ? Math.max(...historyNewestCandidates) : null,
    sizeBytes: queryRecordStats.sizeBytes + searchHistoryStats.sizeBytes,
  }

  // 3. Diagnostics
  const diagRecordStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(started_at) AS oldestAt,
      MAX(started_at) AS newestAt,
      COALESCE(SUM(LENGTH(COALESCE(retrieval_diagnostics_json, '')) + LENGTH(COALESCE(execution_trace_json, ''))), 0) AS sizeBytes
    FROM query_records
    WHERE retrieval_diagnostics_json IS NOT NULL OR (execution_trace_json IS NOT NULL AND execution_trace_json != '[]');
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  const telemetryStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(created_at) AS oldestAt,
      MAX(created_at) AS newestAt,
      COALESCE(SUM(LENGTH(COALESCE(metadata_json, ''))), 0) AS sizeBytes
    FROM search_telemetry;
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  const diagOldestCandidates = [diagRecordStats.oldestAt, telemetryStats.oldestAt].filter((n): n is number => n !== null)
  const diagNewestCandidates = [diagRecordStats.newestAt, telemetryStats.newestAt].filter((n): n is number => n !== null)
  const diagnosticsStats: RecordClassInspection = {
    count: diagRecordStats.count + telemetryStats.count,
    oldestAt: diagOldestCandidates.length > 0 ? Math.min(...diagOldestCandidates) : null,
    newestAt: diagNewestCandidates.length > 0 ? Math.max(...diagNewestCandidates) : null,
    sizeBytes: diagRecordStats.sizeBytes + telemetryStats.sizeBytes,
  }

  // 4. Preferences
  const settingsStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(updated_at) AS oldestAt,
      MAX(updated_at) AS newestAt,
      COALESCE(SUM(LENGTH(key) + LENGTH(value)), 0) AS sizeBytes
    FROM settings;
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  const appMetaStats = queryOne<{ count: number; oldestAt: number | null; newestAt: number | null; sizeBytes: number }>(`
    SELECT
      COUNT(*) AS count,
      MIN(updated_at) AS oldestAt,
      MAX(updated_at) AS newestAt,
      COALESCE(SUM(LENGTH(key) + LENGTH(value)), 0) AS sizeBytes
    FROM app_meta;
  `) || { count: 0, oldestAt: null, newestAt: null, sizeBytes: 0 }

  const prefOldestCandidates = [settingsStats.oldestAt, appMetaStats.oldestAt].filter((n): n is number => n !== null)
  const prefNewestCandidates = [settingsStats.newestAt, appMetaStats.newestAt].filter((n): n is number => n !== null)
  const preferencesStats: RecordClassInspection = {
    count: settingsStats.count + appMetaStats.count,
    oldestAt: prefOldestCandidates.length > 0 ? Math.min(...prefOldestCandidates) : null,
    newestAt: prefNewestCandidates.length > 0 ? Math.max(...prefNewestCandidates) : null,
    sizeBytes: settingsStats.sizeBytes + appMetaStats.sizeBytes,
  }

  const policy = loadRetentionPolicy(db)
  const totalSizeBytes = savedStats.sizeBytes + historyStats.sizeBytes + diagnosticsStats.sizeBytes + preferencesStats.sizeBytes

  return {
    classes: {
      saved: {
        count: savedStats.count,
        oldestAt: savedStats.oldestAt,
        newestAt: savedStats.newestAt,
        sizeBytes: savedStats.sizeBytes,
      },
      history: historyStats,
      diagnostics: diagnosticsStats,
      preferences: preferencesStats,
    },
    totalSizeBytes,
    policy,
  }
}
