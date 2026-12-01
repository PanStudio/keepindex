# KeepIndex Upgrade and Recovery Guide

This guide covers upgrading KeepIndex to version 1.2, understanding automated database migrations, locating pre-migration backups, performing rollbacks, and verifying system health.

## Overview of the v1.2 Upgrade

KeepIndex v1.2 introduces two database schema migrations:

* **Migration v7 (Incremental Indexing)**: adds the `knowledge_files` manifest table to track file modification times, sizes, and content hashes, enabling incremental indexing.
* **Migration v8 (Collections v2)**: renames the v1.1 `collections` table to `legacy_collections_v1`, creates normalized library tables (`library_items`, `library_item_versions`, `library_evidence`, `library_collections`, etc.), and initializes the `library_fts` virtual table for recall search.

## Upgrade Procedure

### Docker Deployments

To upgrade a containerized KeepIndex installation:

1. Navigate to your repository directory:
   ```bash
   cd /path/to/keepindex
   ```
2. Pull the latest release or checkout the release tag:
   ```bash
   git fetch origin
   git checkout release/v1.2
   ```
3. Rebuild and restart the containers in the background:
   ```bash
   docker compose up -d --build
   ```

> [!CAUTION]
> **Never run `docker compose down -v` during an upgrade.**
> The `-v` flag deletes named Docker volumes, destroying `/data/keepindex.sqlite`, your Collections, your search history, and your index. Always use `docker compose up -d --build` or `docker compose down` (without `-v`).

### Native Bun Deployments

To upgrade a native installation:

1. Stop any running KeepIndex processes:
   ```bash
   bun run keepidx stop
   ```
2. Fetch and checkout the target release:
   ```bash
   git fetch origin
   git checkout release/v1.2
   ```
3. Install pinned dependencies:
   ```bash
   bun install --frozen-lockfile
   ```
4. Start the server:
   ```bash
   bun run dev
   ```

## Optional local model tiers

The upgrade preserves the selected connection and model. Model tiers are disabled until configured in **Settings → Local model tiers**. Choose advertised local models for Quick, Balanced, and Deep; Deep requires a thinking-capable model. Save the configuration, then use **Auto intelligence** or an explicit tier in the workspace. **Selected model** keeps reproducible runs on the existing default, including the correctness corpus.

On this validation workstation the explicitly tested tier choices are `Gemma-4-E2B-QAT`, `Gemma-4-26B-A4B-it-MTP-GGUF`, and `Qwen3.8-27B-GGUF`. Availability, model loading latency, and quality depend on the local runtime. See the release validation report for the actual tested configuration and outcomes; these names are not application defaults. The runtime may need to load or evict a model when switching tiers. Deep inference has a ten-minute upper bound; users can cancel while it runs. The quick and deep probes have not established reliable cited-answer quality, so keep Selected model for baseline comparisons.

Tier preferences are stored with the local AI connection and require no additional database migration. Follow-ups use completed query records, so a turn removed by retention cannot be continued; start a new question when the interface reports that the previous answer is unavailable.

## Automated Pre-Migration Backups

Before executing any schema alterations, KeepIndex automatically creates a pre-migration backup of your data.

### Location and Permissions

* **Directory**: `<database_directory>/backups/` (for example, `server/backups/` in native development or `/data/backups/` in Docker).
* **Filename pattern**: `keepindex-schema-v<fromVersion>-before-v<toVersion>-<timestamp>.json` (for example, `keepindex-schema-v6-before-v8-1789162181253.json`).
* **Permissions**: directory created with mode `0700` (owner read/write/execute only); backup file written with mode `0600` (owner read/write only).

### Backup Payload Format

The backup file is a structured JSON dump:

```json
{
  "schema": "keepindex-pre-migration-backup",
  "version": 1,
  "fromSchemaVersion": 6,
  "toSchemaVersion": 8,
  "createdAt": "2026-09-11T16:30:00.000Z",
  "tables": {
    "collections": [ ... ],
    "search_history": [ ... ],
    "shared_sessions": [ ... ],
    "app_meta": [ ... ]
  }
}
```

### Safety Invariant

The pre-migration backup executes before the migration transaction begins. If writing the backup file fails for any reason (such as disk full or permission denial), the server aborts the startup sequence immediately. The database is never modified without an existing recovery copy.

## Migration Details: Schema v6 to v8

Database migrations execute inside an immediate transaction (`BEGIN IMMEDIATE;` ... `COMMIT;`).

### Step 1: Migration v7 (Incremental Manifest)

Migration v7 creates the manifest table used by the incremental crawler:

```sql
CREATE TABLE IF NOT EXISTS knowledge_files (
  resource_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  size INTEGER NOT NULL,
  modified_at INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'indexed' CHECK (status IN ('indexed', 'failed', 'skipped')),
  chunk_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  PRIMARY KEY (resource_id, file_path)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_files_resource ON knowledge_files(resource_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_files_hash ON knowledge_files(content_hash);
```

### Step 2: Migration v8 (Collections v2 Schema)

Migration v8 renames the existing v1.1 table and creates the v1.2 relational structure:

1. **Table Rename**: `ALTER TABLE collections RENAME TO legacy_collections_v1;`. The legacy table is never dropped and preserves all previous saved answers.
2. **Library Items**: `CREATE TABLE IF NOT EXISTS library_items (...)` defines core saved records with lifecycle statuses (`active`, `archived`, `trashed`) and verification statuses.
3. **Version History**: `CREATE TABLE IF NOT EXISTS library_item_versions (...)` tracks body markdown revisions.
4. **Evidence Store**: `CREATE TABLE IF NOT EXISTS library_evidence (...)` creates the content-addressed evidence ledger.
5. **Join Tables**: `library_item_evidence`, `library_citations`, `library_memberships`, `library_tags`, `library_links`, and `library_views`.
6. **Virtual Recall Index**: `CREATE VIRTUAL TABLE IF NOT EXISTS library_fts USING fts5(...)` indexes retained titles, notes, and excerpts.

## What to Do If a Migration Fails

If an error occurs while executing a migration step:

1. **Automatic Rollback**: SQLite automatically executes a `ROLLBACK;`. The database file remains at its previous schema version.
2. **Inspect Server Logs**: review the startup log for specific error messages:
   ```bash
   docker compose logs keepindex
   ```
3. **Pre-Migration Safety**: your data is intact in the database and preserved in the JSON backup under `<database_directory>/backups/`.
4. **Running on Earlier Version**: because the database was rolled back, you can restart the previous KeepIndex container image or git tag without database corruption while troubleshooting.

## Rollback Procedure

If you must roll back to KeepIndex v1.1 after a completed upgrade:

1. Stop the KeepIndex service:
   ```bash
   docker compose stop keepindex
   ```
2. Checkout the v1.1 release tag:
   ```bash
   git checkout tags/v1.1.0
   ```
3. Locate the database file:
   * Native: `server/keepindex.sqlite`
   * Docker: inside volume `keepindex-data` at `/data/keepindex.sqlite`
4. If you created a manual copy of `keepindex.sqlite` before upgrading, restore that copy.
5. Alternatively, inspect the `legacy_collections_v1` table: since v1.2 renames `collections` to `legacy_collections_v1` without dropping it, your v1.1 data remains intact. If needed, rename `legacy_collections_v1` back to `collections`:
   ```bash
   sqlite3 server/keepindex.sqlite "ALTER TABLE legacy_collections_v1 RENAME TO collections; PRAGMA user_version = 6;"
   ```
6. Rebuild and restart the v1.1 image:
   ```bash
   docker compose up -d --build
   ```

## Independent Library Backup and Export

In addition to database-level backups, you can export your Collections as an independent archive:

### Exporting via Web Interface

1. Open **Collections** in the top navigation.
2. In the sidebar, click the **Export** button.
3. Choose **JSON format** (or Markdown archive) and click **Export**.
4. The downloaded file contains all saved items, versions, notes, tags, and citation linkages.

### Exporting via API

You can trigger an automated export via `curl`:

```bash
curl -fsS "http://localhost:5173/api/library/export?format=json&includePrivate=true" -o keepindex-library-backup.json
```

## Post-Upgrade Verification

Perform these verification checks after upgrading to confirm normal operation:

### 1. Check Server Health

Verify that the application, database, and search providers report healthy status:

```bash
curl -fsS http://localhost:5173/api/health
```

Confirm that the output includes:
* `"database": true`
* `"schemaVersion": 8`
* `"searchProviders"` array containing `searxng`

### 2. Verify Collections Stats

Verify that the library service loaded and initialized the Collections tables:

```bash
curl -fsS http://localhost:5173/api/library/stats
```

The response should return numeric counts for `total`, `active`, `archived`, `trashed`, `collections`, `tags`, and `evidence`.

### 3. Test Saved Recall

Verify that the recall engine queries the `library_fts` table without error:

```bash
curl -s "http://localhost:5173/api/search?q=test&target=saved"
```

The endpoint should return HTTP 200 with a structured search response.
