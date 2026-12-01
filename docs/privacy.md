# KeepIndex Privacy and Data Retention

KeepIndex is designed from the ground up as a private knowledge and search tool that executes on your own computer. This document details how network boundaries are enforced, how data is classified and retained, what deletion means technically, and how external integrations operate.

## Network Egress Boundaries

KeepIndex separates local analysis from external network activity.

### What Leaves the Computer

Only two categories of outbound traffic may leave your machine:

1. **Public search queries**: When you search using public web modes, the outgoing search query is sent to your configured search providers, such as a local SearXNG container or an external search API. The query sent is strictly the text of your query or documented query expansions generated directly from it.
2. **Explicitly selected remote AI endpoints**: If you choose to configure and activate an external AI endpoint, such as a remote OpenAI-compatible gateway (for example LiteLLM) or another compatible remote provider, inference prompts are sent to that specific remote endpoint. If you use local inference runtimes such as Lemonade, Ollama, or LM Studio on your machine, prompts never leave your local system.

### What Never Leaves the Computer

The following data categories never cross the network boundary to public search engines:

1. **Local file contents and paths**: Passages indexed from your local folders, Obsidian vaults, or connected documents are never transmitted to public search engines.
2. **Saved Collections and notes**: Personal notes, saved answers, and highlighted citations remain local and are never forwarded to search providers.
3. **Research trail expansions with private context**: When you perform deep research over mixed sources, the presence of local evidence automatically blocks the gap-fill analyzer from issuing outbound web queries based on private text.
4. **Telemetry and diagnostic logs**: KeepIndex does not transmit usage telemetry, crash dumps, or query traces to any external server or analytics service.

## Four Explicit Record Classes

KeepIndex classifies stored information into four distinct record classes. Each class has its own lifecycle, storage location, and retention rules.

### 1. Saved Knowledge (`saved`)

Saved knowledge consists of items you deliberately choose to keep. This includes saved answers, personal notes, extracted source cards, and citation links organized into Collections.

* **Storage location**: Local SQLite database tables (`library_items`, `library_evidence`, `library_collections`, `library_memberships`, `library_tags`, `library_links`, `library_views`).
* **Retention policy**: Saved knowledge is never automatically pruned or deleted by background processes.
* **Deletion controls**: Items remain until you explicitly move them to the trash or permanently delete them.

### 2. Search and Query History (`history`)

Query history records previous user searches, synthesized answers, retrieved source packages, execution timing metrics, and token consumption statistics.

* **Storage location**: Local SQLite database tables (`query_records`, `search_history`).
* **Retention policy**: By default, history records are retained for 90 days. You can adjust this duration to 30 days, 180 days, 365 days, or retain history indefinitely. You can also disable query history logging entirely or disable storing synthesized answer text.
* **Deletion controls**: You can clear all search and query history at any time using the Clear History action in Settings.

### 3. Operational Diagnostics and Traces (`diagnostics`)

Diagnostics capture operational telemetry, including retrieval execution plans, phase latencies, engine response status, and error states.

* **Exclusion of secrets by construction**: Sensitive authentication tokens, API keys, authorization headers, and credential query string parameters are stripped before diagnostic records or execution traces are written to disk.
* **Storage location**: Diagnostic columns in `query_records` (`retrieval_diagnostics_json`, `execution_trace_json`) and the `search_telemetry` table.
* **Retention policy**: Diagnostics are retained for 14 days by default and capped at a maximum of 2,000 records. When diagnostic records expire before query history rows, KeepIndex blanks the diagnostic columns while preserving the user query record.
* **Deletion controls**: You can clear operational diagnostics at any time using the Clear Diagnostics button in Settings.

### 4. Settings and Preferences (`preferences`)

Preferences store explicit application configuration, AI model selections, connection endpoints, theme options, and search focus settings.

* **Storage location**: Local SQLite tables (`settings`, `preference_records`, `app_meta`).
* **Retention policy**: Settings persist until you modify them or choose to reset KeepIndex to factory defaults.
* **Deletion controls**: You can reset settings to built-in factory defaults from the Recovery and Data section in Settings.

## Automatic Retention Scheduling

KeepIndex runs a background retention scheduler hourly. When the scheduler triggers, it executes the active retention policy:

1. Expired query records and search history rows exceeding the configured retention window are deleted.
2. If storing answer text is disabled, answer bodies are zeroed in surviving records.
3. Diagnostic columns on records older than the diagnostic window are set to null, and execution traces are reset.
4. If the diagnostic record count exceeds the configured maximum records cap, older diagnostic entries are blanked.
5. Telemetry rows exceeding the time window or record cap are removed.

You can also trigger this cleanup on demand by clicking Apply Retention Now in the Privacy Settings panel.

## Deletion Semantics and Storage Behavior

Understanding how digital storage handles data deletion is important for security expectations:

* **SQLite page reuse**: When KeepIndex deletes records, SQLite marks the corresponding database pages as free within the write-ahead log (WAL) and main database file. These freed pages are reused for future write operations.
* **No forensic secure erasure**: Operating systems and solid-state drives (SSDs) employ complex wear leveling and flash translation layers. SQLite page deletion does not guarantee physical block overwrite or cryptographic wiping of flash memory cells.
* **Independence of backups and exports**: Deleting records inside KeepIndex affects only the active working database. It does not modify, redact, or delete existing JSON database backups, exported archives, or Markdown export files saved elsewhere on your computer.
* **Connected local files remain untouched**: Deleting saved items, search history, or the entire knowledge index will never modify, move, or delete original files located within your connected folders or vaults.

## Browser History Import Is Explicit

KeepIndex includes support for searching relevant browser history, but this capability operates under strict boundaries:

1. **Manual import only**: Importing browser history is an explicit action initiated by the user.
2. **No background surveillance**: KeepIndex does not monitor your browser in the background, does not install browser extensions, and does not maintain a live hook into your ongoing web browsing.
3. **Local indexing**: Imported browser entries are stored solely in your local database and can be purged at any time.
