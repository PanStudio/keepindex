# KeepIndex v1.2 Release Notes

KeepIndex v1.2 introduces the Collections v2 subsystem, a persistent SQLite FTS5 local index engine, an extensible search provider registry, structured data retention classes, and automated pre-migration backups.

## Model tiers and follow-ups

* **Optional local model tiers**: choose a quick, balanced, and deep thinking model from the active local connection in Settings. Auto routes focused lookups to quick, explanations and comparisons to balanced, and research or complex synthesis to deep. Explicit tier and selected-model controls remain available. Routing does not change the active connection or default model; unavailable tiers report an error instead of silently switching models.
* **Conversation-aware follow-ups**: the follow-up dock and related questions continue the accepted answer. The backend resolves prior turns from completed query records, expands retrieval with the topic's user-authored questions, and treats prior answers as conversation context rather than factual evidence. Each new answer is checked against newly retrieved sources.
* **Earlier answers stay accessible**: expand earlier turns above the current answer. Their citation links resolve against that turn's original sources. Ordinary follow-ups in Auto keep the conversation model; explicit tier changes or deeper questions can escalate.
* **Scope**: grounded conversation continuity currently lasts within the open workspace. A reload or a new standalone search starts a new conversation. Collections remain the durable way to keep an answer. The last eight accepted turns are retained for continuation, including the original topic.

## Collections

* **Normalized SQLite Architecture**: saved knowledge moves from browser local storage to an authoritative relational schema in SQLite (`library_items`, `library_item_versions`, `library_evidence`, `library_collections`, `library_memberships`, `library_tags`, `library_links`, and `library_views`).
* **Explicit Component Save Policies**: eight save components (`answer`, `citations`, `excerpts`, `links`, `localPointers`, `trail`, `runtime`, `snapshots`) provide granular control over what text and metadata is stored. Seven presets (`complete`, `selection`, `prose`, `links`, `local-pointers`, `evidence`, `trail`) configure common combinations.
* **Collections Workspace**: a three-column interface for browsing items, managing flat collections, filtering by tags or verification statuses, and creating saved views.
* **Evidence Ledger and File Verification**: each saved card displays associated source citations. For local files, the ledger compares the saved excerpt against the current disk file to report whether the file is unchanged, modified, missing, or unauthorized.
* **Version History**: edits to saved items create incremental version records in `library_item_versions` without mutating or overwriting previous drafts.
* **Two-Way Links and Suggestions**: saved items can be linked explicitly with relationships (`related`, `suggested`, `derived`), and the engine suggests related items based on content overlap.
* **Grounding via Recall**: Collections items are indexed in a dedicated `library_fts` virtual table. Future searches recall relevant saved knowledge with `[S n]` citations and `savedIn` collection provenance.
* **Export and Import**: export items as Markdown archives or structured JSON with privacy preview screens. Import supports schema validation and automatic conflict de-duplication.

## Search and Indexing

* **Persistent SQLite FTS5 Index Engine**: local knowledge chunks are stored on disk in SQLite using the FTS5 full-text search extension (`unicode61` tokenizer). Search queries retrieve candidate pools via FTS5 BM25 before applying in-process ranking heuristics.
* **Incremental Manifest Crawling**: table `knowledge_files` tracks modification times, sizes, and content hashes for all indexed files. Refreshes skip unchanged files entirely.
* **Bounded Batching and Event Loop Cooperation**: index worker commits transactions in batches capped at 48 files or 2,400 chunks and yields to the Bun event loop between batches.
* **Shared Index Budget**: connected resources share a default combined budget of 40,000 files and 250,000 chunks; adding a new resource is refused when the shared budget is full.
* **Measured Benchmark Results**:
  * Peak resident memory during indexing dropped from 6,106 MiB in v1.1 to 135 MiB in v1.2 (a 45x reduction).
  * Peak resident memory during index refresh dropped from 12,537 MiB in v1.1 to 114 MiB in v1.2 (a 110x reduction).
  * Incremental refresh duration dropped from 42,376 ms (42.4 s) in v1.1 to 2,238 ms (2.2 s) in v1.2.
  * Warm local query latency at 160,000 chunks dropped from 235.9 ms p50 (1,358.6 ms p95) in v1.1 to 2.3 ms p50 (9.2 ms p95) in v1.2.
  * Server health check p95 latency during active background indexing dropped from 10,938.0 ms in v1.1 to 468.5 ms in v1.2.
  * Collections bulk ingestion achieved 63.1 items per second (2,500 synthetic items in 39,618 ms), occupying 50,028,544 bytes (47.7 MB) on disk.
  * Single item save latency measured 23.7 ms p50, and recall candidate search measured 15.1 ms p50.

## Providers

* **Extensible Search Provider Registry**: `SearchProviderRegistry` orchestrates public search adapters implementing a typed contract (`SearchProvider`).
* **Typed Failure Taxonomy**: provider failures are typed into structured kinds (`missing-credentials`, `invalid-credentials`, `quota-exhausted`, `budget-exceeded`, `unsupported-option`, `throttled`, `timeout`, `malformed-response`, `unavailable`, and `aborted`) with explicit `retryable` and `retryAfterMs` fields.
* **Built-in Adapters**:
  * **SearXNG (Local)**: default self-hosted provider running on port 8888.
  * **Brave Search**: direct TypeScript adapter for web and news search; includes automatic stripping of `brave` and `braveapi` from SearXNG requests when active to prevent double fan-out costs.
  * **GitHub Releases**: keyless public lookup for open-source repository release tags, dates, and changelogs.
* **Circuit Breaking and Caching**: registry trips a 60-second circuit breaker after three consecutive provider failures and caches successful responses in an in-memory LRU cache for 10 minutes.
* **Local Budget Controls**: daily request limits (`requestsPerDay`) and monthly spend caps (`monthlySpendUsd`) can be set per provider and are evaluated before dispatch.

## Privacy

* **Four Explicit Record Classes**: data is segregated into `saved` (retained indefinitely), `history` (configurable retention, default 90 days), `diagnostics` (retained 14 days, capped at 2,000 records), and `preferences` (retained until modified).
* **Automated Retention Scheduling**: an hourly background worker prunes expired search records, blanks answer bodies if configured, and cleans expired diagnostic columns.
* **Diagnostic Secret Stripping**: authentication tokens, API keys, and authorization headers are stripped by construction before traces or diagnostic records are written to disk.
* **Network Egress Invariants**: local file contents, saved Collections, and private context expansions are blocked from crossing network boundaries to public search providers.

## Fixes

* **Local citation repair**: zero-citation Ask drafts receive one bounded source-aware repair, with valid-identifier, lexical-support, structure, length, and coverage checks. The 80% gate remains unchanged. Unsupported drafts remain withheld.
* **Evidence freshness and admission**: release-list hydration respects explicit date cutoffs; hydrated primary text replaces stale discovery snippets; local and saved evaluation fixtures are excluded from ordinary factual answers. Mixed private/public questions retain their private subject during retrieval. ISO publication timestamps are checked as literals, closing the gap exposed by the live same-name project release query.
* **Gateway thinking control**: a LiteLLM gateway ignores `chat_template_kwargs`, so KeepIndex also sends `reasoning_effort: "none"` when thinking is off.
* **Complete multi-part answers**: Ask synthesis answers each part of a multi-part question in its own terms, defines named forms, states how a source-use limit was applied, and keeps section names out of citation brackets.
* **Literal gate precision**: a question's own cutoff date is a premise inside `Unknown:` and `Task premise:` statements, and each version or date is checked against the citation of its own sentence.
* **Embedding routing**: a connection's embedding model stays on that connection; the environment model reaches other connections only through an explicit `KEEPINDEX_EMBEDDING_URL`.
* **Omnibar overlays**: opening the Collections scope closes the history dropdown that used to cover it.
* **Provider toggles**: updating an enabled flag preserves inherited settings, including the Docker SearXNG URL, and resets stale circuit/cache state.

* **Absolute Local Evidence Admission (KIX-01)**: added absolute term-coverage floor checking alongside relative BM25 normalization, preventing irrelevant vault chunks from scoring an artificial 1.0 against empty topic domains.
* **Lexical Support Gating for Citation Repair (KIX-02)**: post-generation repair now requires claim-to-source lexical overlap before accepting newly introduced citations.
* **Metadata-Only Extraction Filtering (KIX-03)**: failed document extraction stubs are excluded from citable evidence packs, and absolute home directory paths are stripped.
* **History Recency Bias Neutralization (KIX-04)**: eliminated synthetic recency bonuses applied to browser-history items, ensuring that history candidates compete on lexical relevance alone.
* **Query History Ledger Scoping (KIX-17)**: restricted `sourcePack.web` logging in durable query records to sources that were actually selected for the fused response.
* **Exclusion Token Boundary (KIX-08)**: changed keyword exclusions from raw substring containment to whole-token matching against precomputed token sets.
* **Parse-Free Expansion Queries (KIX-09)**: model-generated query expansions bypass the user operator parser, preventing stray tokens from converting search branches into unintended hard filters.
* **Vault-Only Diagnostics Classification (KIX-13)**: requests with `target=vault` now record `web.state: 'skipped'` rather than recording false provider timeouts or relevance misses.
* **Request-Scoped Model Fallback (KIX-14)**: fallback inference model selections are scoped strictly to the active request and no longer mutate the global default model.

## Known Limitations

* **Correctness corpus not yet 5/5**: on a remote LiteLLM gateway model (December 1, 2026) the unchanged corpus passes seasons, Bun and HTTP reliably; the research case passes in some runs and the fusion case is substantively right but misses the harness phrasing. The September local Lemonade default scored 0/5 and has not been re-measured. See the release report.
* **Local tiers require quality validation**: E2B routing worked but its simple grounded lookup was withheld. A Qwen deep request reached the intended thinking model but exceeded the original three-minute timeout. Deep requests now have a bounded ten-minute inference allowance; a subsequent 319-second probe spent its response budget on reasoning and still returned no answer. These models are configurable choices, not validated application defaults.
* **Conversation continuity depends on accepted answers**: a withheld or missing parent cannot start a follow-up. The frontend and backend continuation tests pass; the local live continuity probe could not proceed because its initial answer was withheld.
* **Benchmark Harness Observation Stall**: during synthetic 160,000-chunk benchmark runs, the benchmark harness process experienced an unhandled observation loop stall at the exact millisecond of index completion. While the KeepIndex server remained responsive (answering HTTP requests in under 20 ms), the harness required an internal watchdog timer to complete reporting.
* **Brave Search Live Verification**: the Brave Search provider passed all automated conformance suites and synthetic payload tests, but live production API calls require an active commercial API key and have not been verified against live endpoints in this release.
* **Single-Workstation Testing**: performance and memory benchmarks were conducted exclusively on a Windows/WSL2 workstation. Other hardware and OS configurations have not been verified.

## Upgrade Notes

* Upgrading to v1.2 executes schema migrations v7 and v8.
* An automated backup is created in `<database_directory>/backups/` before any schema changes occur.
* The v1.1 `collections` table is renamed to `legacy_collections_v1` and is never dropped.
* For container deployments, update images using `docker compose up -d --build`. Do not run `docker compose down -v`.
* Refer to [docs/UPGRADE.md](UPGRADE.md) for full rollback instructions and post-upgrade verification steps.
