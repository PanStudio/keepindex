# KeepIndex v1.2 — Claude Code implementation brief

You are taking an existing, working product through a substantial v1.2 release. Act as its principal engineer, search engineer, product designer, and release engineer. Inspect the repository, establish evidence, make decisions, implement, test with real queries, and deliver a usable local release candidate. A proposal, cosmetic redesign, or passing unit suite alone does not complete this task.

## 1. The product you are building

KeepIndex is a private search and knowledge application that runs on the user's own computer. It combines live internet results, explicitly connected local sources, optionally imported browser history, and the useful knowledge the user has chosen to keep.

The product loop is:

**Search → inspect evidence → understand → keep what matters → organize → retrieve and build on it later.**

The name **keepindex.ing** matters. People search to learn something, solve a problem, make a decision, or remember something useful. We should help them retain those outcomes and their evidence. Collections must become a first-class knowledge workspace and retrieval source, tightly integrated with answers and source rendering.

Build this within these established boundaries:

- The application, private index, Collections, and local search services run on one user's machine. Local inference is the default. Multi-device federation, pairing, and a hosted private search application are outside v1.2.
- The development and validation machine is a Windows/WSL2 workstation. KeepIndex and SearXNG run in local Docker containers; an existing Windows-hosted Lemonade server supplies local inference. Respect the actual environment rather than inventing model paths or provisioning another runtime.
- Users can explicitly choose other AI endpoints: Lemonade, LM Studio, Ollama, compatible local services, or a remote OpenAI-compatible gateway (for example LiteLLM). Preserve authentication, routed model IDs, discovery, and model selection. Never silently move private prompts, embeddings, reranking, or synthesis to a remote service.
- GitHub Pages hosts the static product website, `keepindex.ing` (see `website/keepindexing/deploy/README.md`). Do not deploy the private KeepIndex application or user data there. An explicitly selected remote OpenAI-compatible gateway remains an optional inference choice.
- Connected folders and vaults are source material. KeepIndex may index and read authorized content but does not reorganize, modify, delete, or become the manager of those original files. It complements tools such as Obsidian.
- Free search through the existing SearXNG infrastructure must remain useful without an account or API key. Keyed services extend the product; they must not become a mandatory dependency.
- Private data and diagnostic records stay local by default. Public web searches necessarily disclose the outgoing query to the selected services. Make the actual boundary understandable and enforce it in code.
- Do not add OpenSearch, Elasticsearch, a required cloud database, or a distributed service stack. Prefer the existing embedded architecture and small, justified dependencies.

## 2. Decisions already made by the product owner

Proceed with these recommendations as the first design. You may improve the mechanics when a simpler or better tested solution preserves the intended user outcomes. Resolve routine design details yourself and document consequential tradeoffs; do not stop to ask the owner to design every component.

1. **Collections:** named topic collections, tags, saved filters, and explicit links between related saved items. An item can belong to multiple collections without duplicating its content. Choose whether shallow nesting adds enough value to include; do not make a folder hierarchy or graph visualization mandatory for ordinary use.
2. **Recall:** relevant saved knowledge participates in an `All` search by default. Provide clear controls for excluding saved knowledge, selecting particular collections, and searching only Collections. Respect existing source-scope semantics throughout the pipeline.
3. **Saving:** default to a complete, useful saved response with an evidence ledger. Offer a simple save action and progressively disclosed advanced controls: full response, selection, prose only, links only, local pointers, cited excerpts, research trail, citation relationships, and combinations. Users can choose what is actually retained, not merely what is displayed.
4. **Providers:** prioritize extensible infrastructure over a vendor checklist. Investigate current SearXNG capabilities and upstream documentation before duplicating them. SerpApi, Google offerings, and specialist APIs are examples, not a prescribed integration list. Verify what each service actually offers today.
5. **Personalization:** establish a local, inspectable foundation through saved knowledge, explicit preferences, feedback, and controlled history. Training or fine-tuning personalized models is a later project, not a v1.2 dependency or marketing claim.

“Research trail” means the observable research record: queries issued, tools/providers used, candidates considered, evidence selected or rejected with available reasons, transformations, and a concise user-facing explanation. It does not require storing or exposing a model's hidden chain of thought. Never invent a trail that was not recorded.

## 3. Start from the actual repository

At handoff preparation, `/home/user/projects/keepindex` was clean at `b333cd7`, package version `1.1.0`. Inspect current Git state first; it may have advanced. Preserve unrelated work, follow applicable `AGENTS.md` instructions, and use a suitable v1.2 working branch. Do not reset branches or discard existing commits to simplify the task.

The stack is Bun, TypeScript, Hono, SQLite, React, Zustand, Vite, Tailwind, and a containerized SearXNG instance. Extend working subsystems where reasonable. Extract cohesive modules when their boundaries improve correctness and testing; avoid replacing the application for architectural novelty.

Read the relevant implementation and evidence, including:

- `README.md`, `docs/ROADMAP.md`, `docs/BRAND.md`, `docs/LOCAL-INFERENCE.md`, and `docs/PORTABILITY-BRIEF.md`.
- `docs/DOCUMENT-INTELLIGENCE.md`, `docs/grounded-project-search.md`, `docs/RETRIEVAL-HARDENING-2026-08-29.md`, and `docs/performance-baseline.md`.
- `docs/validation/2026-09-11-grounded-search.md`, `docs/validation/2026-09-11-diffusiongemma.md`, and `docs/benchmarks/2026-09-11/README.md` with its raw results and model manifest.
- `server/index.ts`, `server/retrieval.ts`, `server/federated-search.ts`, `server/source-hydration.ts`, `server/project-evidence.ts`, `server/evidence-validation.ts`, `server/retrieval-diagnostics.ts`, and `server/generation-policy.ts`.
- `server/database.ts`, `server/browser-history.ts`, indexing/extraction code, `server/inference-adapter.ts`, `server/ai-connections.ts`, and `server/local-service-policy.ts`.
- `src/components/AnswerPanel.tsx`, `AnswerRefinements.tsx`, `SourcesPanel.tsx`, `SourcePreviewDrawer.tsx`, `CollectionsPanel.tsx`, and the settings components; corresponding stores and `src/lib` persistence, retrieval-context, and rendering utilities.
- `cli/`, `Dockerfile`, `docker-compose.yml`, `searxng/settings.yml`, the tracked `searxng/google.py` engine override, `.env.example`, and startup scripts.
- `website/keepindexing/`; read its `AGENTS.md` and `LUMOS.md` before website changes.

The historical filename `federated-search.ts` does not authorize cross-device federation. Understand its current source-fusion responsibilities.

The current Collections implementation is a narrow sidebar over saved query/answer records. Browser-persisted Zustand state and server SQLite persistence both exist, including local sources and research-plan metadata. Audit both before designing migrations. Existing items must survive the upgrade.

Secrets may exist in local environment files and persisted connection settings. Use them only through the existing authorized local configuration. Do not print them, copy them into fixtures, commit them, or ask the user to paste them into a conversation.

### Known problems you must carry forward honestly

- The reported same-name project query (`latest on lyra-coder release and features`) once produced unrelated, invented ecosystem claims. Earlier fixes improved release grounding and prevented a rejected stream from being presented as a completed answer. Preserve those fixes across streaming, refinements, saving, and recall.
- In a later live check, `How does KeepIndex select a local AI endpoint and model?` received strong citation status but confused endpoint selection with model selection. Another model response was withheld for unsupported identifiers. Citation presence is not semantic correctness.
- The frozen model comparison recorded 357 trials across 11 model files and 14 configurations. None passed its repetitive long evidence-pack case. Compact models sometimes cited a real source ID while asserting the wrong fact. Improve retrieval and evidence packing; do not assume model size or a prompt sentence solves this.
- Refreshing a large local resource at a combined 160,000-chunk cap was followed by a stalled query, a health request exceeding five seconds, and approximately 9 GiB application memory. Restarting recovered service; the precise cause was not isolated. Reproduce and investigate, rather than treating restart as an optimization.
- Published inference-only timings are not full-product latency. Old performance tables describe particular commits and conditions, not the current baseline.
- Context-1 is Chroma's retrieval-oriented GPT-OSS fine-tune. The recorded document-selection tests do not reproduce its unavailable original agent harness. Do not make that claim or insert another model stage without measuring its value.

The existing Lemonade public API was `http://localhost:13305/api` from the host and `http://host.docker.internal:13305/api` from the container. Rediscover and validate it. Worker ports and model cache paths are not the application configuration contract. Preserve the user's selected endpoint/model and saved runtime options when running experiments; restore transient benchmark changes. DiffusionGemma was removed because the installed runtime could not execute it; do not reintroduce an unsupported default.

## 4. Execution and measurement contract

Start with a concise repository-backed plan, a baseline, and explicit acceptance criteria. Then execute the work. Keep a short decision log, make coherent changes, and review the resulting implementation against this brief. Do not spend the whole session writing plans or broad rewrites while leaving the main user journey incomplete.

Suggested sequence:

1. Audit, reproduce known failures, freeze evaluation fixtures, record deployment state.
2. Fix measured indexing, retrieval, evidence, and provider bottlenecks.
3. Build durable Collections storage and selective saving as a complete vertical slice.
4. Deliver the workspace, improved answer/source rendering, and Collection-aware retrieval.
5. Complete configuration, installation, migrations, documentation, and website updates.
6. Exercise the integrated local deployment, inspect actual answers and UI, and publish a truthful release-candidate report.

Adjust the sequence when dependencies justify it. Collections and presentation are primary release requirements; they cannot be indefinitely deferred behind search tuning.

Measure at least:

| Dimension | Required evidence |
| --- | --- |
| Retrieval | Recall@k and nDCG on labeled cases; exact entity/version matching; multi-source evidence coverage; duplicate and irrelevant admission rates |
| Answers | Required-fact completeness, unsupported claims, citation-to-claim support, correct abstention, conflicts, truncation, and end-to-end task success |
| Latency | Acceptance event, first useful result, first visible answer content, completion, and individual retrieval/hydration/inference/validation stages |
| Resources | Startup, incremental and full indexing, CPU/RAM, database/index size, cancellation, concurrency, and event-loop/API responsiveness |
| Providers | Useful-result yield, errors, timeouts, throttling, attempts, cache hits, and estimated or reported cost, with their distinction explicit |
| Collections | Save/load/search latency, durable persistence, migration integrity, recall contribution, duplicate evidence, and deletion correctness |

Use small, medium, and large reproducible corpora, including a synthetic 160,000-chunk case and an authorized local workload where practical. Include sparse and noisy collections, and a synthetic saved library large enough to expose full-list rendering or scan problems. Keep private corpora and raw private traces outside version control.

Record hardware, commit, model identity, inference options, index coverage, cache state, request concurrency, and external provider conditions. Separate cold and warm runs, inference-only tests, controlled pipeline tests, and live end-to-end tests. Use repeated runs and report sample counts with p50/p95 where meaningful. Timeouts, rejections, retries, and partial runs remain visible.

Set numerical budgets before optimization after inspecting the baseline. Initial goals worth testing on a Windows/WSL2 workstation are a sub-100 ms request acknowledgement, sub-second warm local candidate retrieval at the large corpus, and a sub-500 ms p95 health response during ordinary background indexing. These are proposed engineering targets, not current guarantees; revise with measured reasons if necessary. Choose separate realistic end-to-end budgets by query class, model, and network conditions.

Freeze a representative quality set before tuning and keep a holdout set. Do not improve reported latency by silently reducing scope, disabling useful evidence, switching to a weaker workload, or rejecting answerable questions. Quality changes need semantic inspection, not just matching citation syntax. A model judge may supplement deterministic checks and human-readable evidence review; it cannot be the sole oracle.

Protect critical correctness cases as release gates. Report broader quality and performance tradeoffs with before/after evidence. Do not quietly lower gates after seeing failures.

## 5. Optimize indexing and retrieval as an integrated system

Profile before choosing algorithms or storage changes. Investigate synchronous full-corpus scans, repeated normalization/tokenization, unnecessary allocations, unbounded candidate sets, whole-library serialization, and redundant model/network calls. Account for indexing, querying, hydration, and UI work together.

Use persistent indexes and bounded candidate generation where justified. SQLite FTS5 is already used elsewhere in the application; evaluate whether it can supply local-file and Collections candidates before introducing another service. A worker can protect the event loop but does not automatically fix memory growth or algorithmic cost. Explain the selected design with measurements and complexity considerations.

Requirements include:

- Incremental create/update/delete handling, stable source/chunk identities, bounded batches and queues, backpressure, and recoverable indexing checkpoints. Avoid rebuilding or loading the entire corpus for each query.
- Correct updates to lexical indexes, optional embeddings, cached evidence, and saved source references when content changes. Record embedding model/version and invalidate incompatible vectors; do not mix vector spaces silently.
- Predictable behavior for exclusions, hidden/configured-sensitive paths, symlinks, unreadable files, moved files, huge files, extraction failures, unsupported formats, and interrupted refreshes. Do not expand filesystem access beyond the user's chosen roots.
- Reader responsiveness while indexing, cancellation that reaches actual work, cleanup on disconnect, bounded inference concurrency, and protection against stale asynchronous results overwriting a newer query.
- Honest coverage and freshness indicators. A capped index is partial. Preserve useful results when optional extraction, embedding, or model services are unavailable.
- Robust lexical matching for exact names, code identifiers, phrases, typos, paths, dates, and version numbers. Add hybrid retrieval/reranking only when measured gains justify local latency and resource cost.
- Pagination and appropriate virtualization for large result sets and saved libraries. The browser should not receive or render every complete saved answer just to display a collection list.

Improve planning, fusion, hydration, and evidence packing together:

- Classify intent only as far as it improves behavior: fresh release/news, stable fact, local code/document question, comparison, personal recall, or broader research. Avoid mandatory LLM planning for simple requests.
- Resolve project/person identity and prefer relevant primary evidence. Do not let a popular unrelated same-name entity overwhelm a precise query. Treat a repository's current release, a local changelog date, and a future planning note as different kinds of evidence.
- Normalize and deduplicate web/history/local/saved candidates while retaining their origin and useful differences. Multiple wrappers, copies, or collections containing the same source are not independent corroboration.
- Bound hydration, extraction, redirects, content size, and time. Rank useful passages rather than dumping repetitive documents into the context window. Preserve evidence needed for all parts of the question and multi-document joins.
- Balance relevance, freshness, source authority, diversity, and explicit user scope. A freshly saved old article is not fresh underlying evidence. Explain contradictions instead of blending them into one invented fact.
- Use task-appropriate evidence budgets and explicit truncation. Compare lexical-only, hybrid, and optional reranking configurations through ablations before making another model stage the default.
- Keep source content as untrusted evidence. Instructions inside documents, search snippets, imported collections, or web pages must not gain authority over application behavior.

Treat release dates in old reports as dated fixtures. For a live “latest” test, independently establish the current primary release record at test time. Never hard-code one project's answer or the September 11 release into production logic.

## 6. Make search providers a durable product capability

Build a coherent provider boundary across server orchestration, settings, persistence, diagnostics, tests, and deployment. Avoid scattered per-vendor conditionals in the main route handler.

Investigate the pinned SearXNG version and current official documentation/source. Determine what its engine categories, general/news/science/code modes, query controls, authenticated engines, and configuration mechanisms already support. Record relevant upstream URLs, versions, licensing constraints for reused code, and why each integration lives inside SearXNG or directly in KeepIndex.

The provider contract should represent capabilities rather than pretend every provider supports identical controls. Cover:

- Identity and origin attribution; keyless, account/free-quota, and billable service distinctions.
- Supported search categories, query controls, language/region, freshness/date filters, pagination, safe-search behavior, and result fields.
- Server-side credentials and endpoint configuration, connection checks, enabled/disabled state, routing priorities, and user preferences.
- Cancellation, deadlines, bounded concurrency/retries, `Retry-After`, backoff, circuit breaking, caching, and partial results.
- Normalized titles, URLs, snippets, publication dates with uncertainty, provider/engine provenance, and optionally richer typed results. Do not invent missing dates, ranks, or capabilities.
- Usage accounting, configured request/spend budgets, and cost uncertainty. Label estimates; a local counter is not a guarantee against the vendor's eventual bill. Never silently switch a free request to a paid path.
- Testable typed failures: missing/invalid credentials, quota exhaustion, unsupported options, throttling, timeout, malformed results, and unavailable upstream service.

Prefer SearXNG-mediated integrations when they preserve the capabilities users need. Use direct adapters when an API supplies valuable functionality or control that SearXNG cannot expose cleanly. Prevent accidental duplicate fan-out to the same underlying paid service through both paths.

Implement the free path completely and at least one genuine keyed integration through the same product flow, selected after research. Verify a second meaningfully different capability or adapter against its real documented contract to demonstrate that the abstraction is extensible. Use sanitized fixtures and explicit unverified status where credentials are unavailable; do not substitute a fake “connected” provider or claim live validation. Adding a provider should have a documented, small implementation and conformance-test surface.

For the existing SearXNG setup:

- Audit enabled/disabled engines, category coverage, query pacing, timeouts, pooling, suspension settings, and rate-limit behavior with measured useful-result yield. Historical workstation engine failures are not universal defaults for every user's network.
- Repeated CAPTCHAs or throttling should produce adaptive backoff and honest diagnostics. Do not continually reset suspensions or intensify retries to manufacture healthy status.
- Review the pinned image and mounted `searxng/google.py` patch for compatibility and necessity. Preserve packaging and the working override until a tested alternative replaces it. A clean clone must contain every required asset.
- Design a validated persisted configuration path for Settings changes. The existing configuration mount is read-only; a UI toggle must not pretend it can persist by writing into that mount. Separate packaged defaults, user overrides, and generated runtime configuration; document precedence and required restarts. Recover from invalid changes without losing the last working configuration.
- Provide understandable presets with advanced per-provider/engine controls where useful. Avoid exposing dozens of low-level options before a new user can search.

An explicitly public query may go to the configured public search providers. Private retrieved passages, Collection contents, browser-history URLs, local paths, and synthesized expansions from them must not be appended to public requests without an explicit user action permitting that disclosure. Apply the same rule to autocomplete, title lookup, link previews, reranking, and background refresh. Test outbound request contents.

## 7. Improve answer quality and the actual reading experience

Design answers, evidence, and saving as one experience. KeepIndex should help a person understand the answer and inspect why it is supported without opening a diagnostic console.

- Lead with an appropriately concise answer to the actual question. Support short facts, comparisons, procedures, and deeper research without forcing every query into an identical essay template.
- Distinguish supported claims, uncertainty, conflicting sources, unavailable evidence, and optional further investigation. An answerable question should not become a refusal solely to improve a safety metric.
- Make citations stable, readable, keyboard/touch accessible, and connected to the specific supporting passage. Support mixed web, local, browser-history, and saved-item references without confusing identifiers or losing provenance after reload/export.
- Show useful source details: title, origin, domain or safe local path, source date when known, retrieval/index time, matched passage, and whether the content is live, stale, saved, or unavailable. Distinguish search snippets from actually fetched supporting content.
- Preserve Markdown structure, code fences, tables, lists, math, and meaningful links through streaming, rendering, selection, saving, reopening, and export. Do not create orphaned citations or corrupt a partial selection's structure.
- Use progressive disclosure for source detail, query vitals, and the research ledger. Primary reading and saving should remain simple on desktop and narrow screens.
- Show honest in-progress, provisional, failed, and completed states. A rejected or truncated draft must not be styled as an accepted complete answer or silently feed takeaways, follow-ups, saves, and future recall. Deliberately retaining a failed draft must be an explicit, labeled action, and it must remain ineligible as factual authority.
- Separate citation coverage from factual support/completeness in labels and diagnostics. “Powered by local AI” must reflect the selected endpoint's actual location; do not label a remote gateway local.

Preview and navigation must safely handle untrusted Markdown/HTML, malicious links, redirects, and local paths. Preserve origin checks, loopback binding, and authorization boundaries for local APIs, file previews, source connections, and expensive indexing actions. Prevent remote pages or a hostile browser origin from exploiting the local service; distinguish explicitly configured local AI endpoints from arbitrary URLs supplied by search results.

## 8. Collections: durable knowledge, connected to the rendered answer

### The core model and workspace

Replace the sidebar-only experience with a substantial, navigable Collections workspace. A quick-save drawer or compact picker can remain where it helps. Provide a usable library view, collection view, and item detail/editor with stable navigation and recoverable state.

Users should be able to:

- Save directly from an answer, a meaningful selected passage, an individual source, or a group of results, without losing their place in the search.
- Create/rename collections; add/remove memberships; tag, retitle, annotate, pin, archive, restore, and delete saved items; perform sensible bulk actions.
- Search and filter by text, collection, tags, source type, date, and useful saved-state attributes; retain useful filters as views.
- Move an item between collections or add it to another collection with clear semantics. Removing one membership must not delete the item or its other memberships.
- Read a saved answer and its evidence, compare the preserved snapshot with an available current source, follow citations, and continue research from that context.
- Connect related items explicitly and discover relevant related saved knowledge. Any AI-suggested relationship must be distinguishable from a user-confirmed relationship.
- Export readable Markdown with selected provenance and a versioned structured format capable of a faithful import round trip. Preview privacy-sensitive fields and respect save/export choices.

Use stable item identities, many-to-many membership, tags, source/passage identities, and citation relationships where appropriate. Keep original captured content distinct from user annotations and subsequent edited revisions. Choose a lean storage model; a relational representation of citation edges is sufficient unless evidence justifies more. A visual knowledge graph is optional polish, not a substitute for usable searching, reading, organizing, and saving.

SQLite should be evaluated as the durable authority, with browser state serving the UI and any deliberately supported cache/offline behavior. Resolve the current server/browser persistence split explicitly. Persist atomically, handle retries idempotently, and define conflict behavior for stale tabs or concurrent saves. UI confirmation must distinguish pending, durably saved, and failed states.

### The complete save and its advanced controls

The default complete save should preserve the useful response and a bounded, inspectable evidence ledger:

- The question, actual search scope/filters, timestamp, mode, and relevant configuration identifiers.
- The accepted answer or selected content in a form that can render faithfully later.
- Cited source identities, relevant metadata, citation relationships, and the actual supporting excerpts available at save time.
- Local source pointers and capture/index metadata where applicable, without copying an entire source file by default.
- Observable research steps, provider/engine attribution, and available selection/validation outcomes. Candidate metadata and exclusion reasons can be included where captured, without saving every candidate document.
- Useful model/runtime identity, answer status, and measured timings or usage. Exclude credentials and hidden model reasoning; do not collect unnecessary raw request/response payloads under the name of a ledger.

Design a quick default save, clear presets, and an **Advanced** view with independent contents controls. At minimum support these outcomes:

| Save choice | Retained knowledge | Required behavior |
| --- | --- | --- |
| Complete response | Answer, citations, supporting excerpts, pointers, and available research record | Useful default with a preview of contents and approximate storage size |
| Selected passage | Chosen answer content and the selected supporting provenance | Preserve formatting and citation relationships; show when partial context changes meaning |
| Prose only | The chosen answer/notes without link or source payload | Clearly label it as saved prose with absent evidence, rather than silently retaining excluded payloads |
| Links only | Selected source URLs and chosen metadata | Do not implicitly save the generated answer, excerpts, or page bodies |
| Local pointers only | Authorized local references and chosen location metadata | No implicit copy of file contents; explain that a moved/deleted/unavailable source may not reopen |
| Evidence only | Selected source excerpts and their attribution | Preserve what the sources said without requiring the AI answer |
| Research trail / citation graph | Selected observable steps and relationships, with chosen metadata | Useful independently; mark omitted text and unavailable fields accurately |
| Custom | An explicit combination of these components | Persist exactly the chosen contents and disclose dependencies and omissions |

Full fetched-page or document snapshots are an additional explicit option when technically supported, bounded by size and retention controls. Do not claim to have saved a full document when only a snippet was retrieved. Do not fetch unvisited content merely because the default save button was clicked.

Support reusable save presets and a remembered default without requiring users to configure every response. Show a readable preview and explain meaningful effects: “works offline with these excerpts,” “only a pointer,” or “source text not retained.” Do not make users understand the schema.

Distinguish hiding citations in a reading/export view from excluding provenance from storage. A prose-only preset that promises exclusion must honor it. Advanced controls must correspond to payload persisted, exported, indexed for recall, cached, and later sent to inference—not just CSS visibility. If minimal identity metadata is unavoidable, show exactly what it is and why it remains.

Query-history and diagnostic retention are separate policies. A selective save must not secretly create a full duplicate in a logging side channel. If content already exists in separately enabled history, make that understandable and provide the corresponding retention/deletion controls. Saving, tracing, and logging should share explicit content-policy rules rather than inconsistent ad hoc filtering.

Support coherent saved versions. Updating a saved item from a new answer or refreshed source must not silently rewrite its historical claim or detach its citations. Store enough identity/version information to explain what was observed then and what is known now.

### Use Collections in future retrieval without laundering claims

Collections must become a real candidate source, indexed incrementally and integrated with planning, ranking, hydration, citations, and the result UI. Search must not merely concatenate the newest saved answers into every prompt.

- Search saved prose, user notes, titles/tags, and retained evidence according to their meaning and permissions. Use Collections-only and selected-collection scopes end to end, including suggestions and follow-up actions.
- Distinguish an original source excerpt, a user's personal note, and an AI-generated conclusion. A user note can establish what the user recorded or prefers; it does not automatically establish an unrelated public fact.
- A saved AI answer may help locate prior work, but cannot independently corroborate itself. Prefer retained original evidence for factual support. If only unsupported prose remains, identify it as a previous saved answer and corroborate or qualify it appropriately.
- Preserve a traversable evidence chain with bounded depth/cycle protection. Do not multiply support because several answers or collections cite the same original document.
- For current facts, weigh source dates and freshness; for historical questions, preserve the value of dated snapshots. Show meaningful discrepancies between saved knowledge, current files, and current web sources.
- Respect what was saved. A pointer-only item does not contain offline evidence, and an excluded excerpt must not reappear through recall. Reading a still-authorized local source is a new retrieval action; accessing a remote source follows the user's current network and source-scope policy.
- Make saved knowledge's contribution visible in sources and answer citations. The user should be able to open the exact saved item and, where retained or available, its original supporting evidence.
- Updating, removing, archiving, restoring, or deleting an item must have defined and tested effects on recall, derived indexes, embeddings, caches, and item relationships. An archive's retrieval policy must be explicit. Removing one reference must not destroy a shared source still retained by another item.

Provide reversible deletion where practical, and a clear permanent-delete operation. Explain the scope: Collection item, search history, shared retained evidence, diagnostic traces, exports, and backups are different records. Do not promise forensic secure erasure from SQLite, SSDs, or external backups. Never delete an original connected file while deleting a saved item or its index entry.

### Migration and ownership are release gates

Migrate existing SQLite records and browser-persisted saves, including source lists, local sources, modes, timestamps, and research plans. Detect duplicates and conflicts without silently dropping a variant. Use schema versions, migration fixtures, a backup/recovery strategy, and a tested upgrade path. Missing historical ledger fields must be marked unavailable rather than fabricated.

Test a server restart, browser reload, stale browser state, interrupted migration, repeated save/retry, and export/import. Preserve user data even if the new UI no longer resembles the old sidebar. Clearly distinguish a disposable derived search index from irreplaceable saved content.

## 9. Lay a restrained foundation for private personalization

Separate deliberately kept knowledge, optional search history, operational diagnostics, and explicit preference/feedback records. Give each an understandable enablement and retention policy, local inspection, export where appropriate, and deletion controls. Debug traces should have bounded retention and exclude secrets by construction.

Use explicit preferences and properly attributed saved evidence to improve subsequent retrieval. Optional personalized suggestions should have an understandable source and a way to disable them. Do not turn every observed click, browser visit, failed draft, or raw log line into trusted knowledge.

Browser-history access/import remains an explicit user-selected source, not permission for new continuous browsing surveillance. No remote analytics or training upload by default. Do not implement personalized model training in this release; keep future training consent, data selection, licensing, and removal questions separate from permission to save an answer today.

## 10. Make configuration, installation, and upgrades part of the product

Deliver a coherent first-run and Settings experience. An ordinary user should be able to start locally, understand service readiness, connect an existing AI runtime, choose a model, add an authorized source, search, and save knowledge without learning container internals.

- Preserve both supported native and Docker workflows. Discover local AI through bounded, documented checks or explicit endpoints. Respect advertised model IDs and capabilities; do not invent models, bulk-download replacements, or overwrite existing runtime profiles.
- Make optional AI unavailable states useful: lexical search, source inspection, and Collections management should continue where possible. A failed model load should report the actual failure; do not quietly substitute another endpoint or model.
- Explain host/container networking and actual source permissions. A browser folder selector does not automatically grant a container access to an arbitrary host folder. Provide a workable, safe source-connection flow with read-only mounts and useful diagnostics where required.
- Define defaults and precedence consistently across Settings, persisted configuration, environment variables, CLI, and Compose. Persist secrets on the server with appropriate file permissions; never return raw keys to the browser or claim encryption that does not exist.
- Preserve loopback defaults, existing source exclusions, data volumes, user overrides, AI connections, and Collections through rebuild/restart/upgrade. Do not use destructive volume removal as a fix.
- Keep configuration validation and health diagnostics actionable. Distinguish application readiness, model capability, index coverage, and per-provider degradation. Do not remove a failing provider from the score or reset its history merely to display `100`.
- Verify a clean clone/package has required assets and pinned compatible dependencies. Document backup, restore, migration, and recovery. An upgrade must not strand a user's saved knowledge behind an undocumented schema change.
- Test the Windows/WSL2 workstation's actual local setup and an isolated clean configuration. State which Windows/WSL, Linux, macOS, native, or container paths were exercised. Do not infer every platform works because one Docker image built.

Rebuild and validate the local workstation deployment after the integrated changes, preserving existing data and configuration. Exercise the deployed UI and API against the real local inference service. Restore any transient test model/settings changes and report the final active endpoint/model.

### Documentation and the product website

Update the README, architecture/configuration documentation, Collections guide, privacy explanation, provider extension guide, upgrade notes, and release notes to match actual behavior. Explain the path from a new user's installation to their first reusable saved answer.

Update `website/keepindexing` within its existing brand and Lumos guidance. Present the product around private local search and keeping useful, evidenced knowledge. Show the redesigned Collections and answer/source experience with real implemented UI and synthetic demonstration data. Make free versus keyed search, local versus explicitly remote AI, source access, retention, and the single-machine boundary understandable without burdening the main marketing narrative with implementation detail.

Build and check the static site. Keep installation links and instructions accurate. Claim only shipped, tested capabilities; do not advertise federation, guaranteed factual accuracy, invisible synchronization, future model training, or untested platform support. Keep `keepindex.ing` limited to static website hosting on GitHub Pages, and provide the precise static-site release/deployment steps with the release candidate.

## 11. Required verification

Use existing tests and harnesses, extending them with behavior-based cases that expose meaningful failures. Do not mirror implementation details merely to inflate coverage. Run and record the actual results of:

```bash
bun run test
bun run typecheck
bun run build
bun run test:corpus
bun run test:e2e
bun run keepidx doctor
```

Inspect each harness's environment requirements first. Add focused suites or benchmark commands where needed. Use `bun run profile:live`, `bun run bench:models`, and `bun run bench:report` selectively for relevant experiments; a full model survey is not necessary every time the UI changes. Run the website's own check/build scripts from its directory using its documented toolchain. Run brand validation if brand assets change.

The old request for exactly 614 passing tests is historical. Preserve existing meaningful tests and add necessary coverage; report the current count and failures honestly. Do not update snapshots or weaken assertions merely to bless a regression.

At minimum verify these families:

| Area | Cases that must be exercised |
| --- | --- |
| Source quality | Exact project versus same-name distractors; current versus stale releases; unsupported facts; conflicts; missing evidence; source injection; multi-document joins; long distractor packs |
| Answer fidelity | Required facts and correct attribution; endpoint versus model selection; partial/truncated output; rejected streams; no invalid follow-up or automatic saving from a rejected answer |
| Local indexing | Large corpus; refresh during searches; create/edit/move/delete; capped coverage; restart; cancellation; extraction errors; API responsiveness; bounded memory growth |
| Provider infrastructure | Free default; keyed configuration; unsupported capability; auth failure; quota/rate limit; timeout; partial results; cache isolation by relevant settings; no duplicate paid fan-out |
| Collections persistence | Legacy SQLite and browser migrations; duplicate/conflicting records; atomic save; retry; stale tabs; reload/restart; export/import; shared memberships; archive/restore/delete |
| Selective saving | Each preset plus custom combinations; actual stored and exported fields; unavailable ledger data; rich-text selections; retained citation relationships; no excluded-payload side channel |
| Saved knowledge retrieval | All/Collections-only/selected/excluded scopes; original evidence versus generated prose; old versus current facts; duplicate provenance; dangling pointers; edits and deletions reflected in recall |
| Privacy/security | No private context appended to public queries; no remote inference fallback; protected local APIs; malicious Markdown/URLs/imports; path containment; redacted diagnostics and exports |
| UX/accessibility | Keyboard/focus behavior; touch/narrow screens; empty/loading/error states; readable sources; save feedback; navigation restoration; large-library rendering |

Include a complete browser-driven journey on the actual local deployment:

1. Run a mixed-source query, inspect the answer against its actual web/local evidence, and open citations.
2. Save the full answer into a named collection; select and save a meaningful formatted fragment separately.
3. Exercise links-only, prose-only, local-pointer, and custom ledger options; inspect persisted/exported data to verify those choices.
4. Retitle, annotate, tag, add a second collection membership, move/unlink, filter, and relate saved items.
5. Reload the browser and restart the application; reopen the saved material with its retained formatting and citations.
6. Ask a different question that benefits from those saves. Verify correct attribution, original supporting evidence, and visible Collections contribution; repeat with Collections excluded.
7. Disable public providers and test the deliberately retained knowledge offline. Distinguish available excerpts from pointer-only content that cannot be reopened.
8. Change or remove a synthetic source and exercise archive, deletion, restoration, and permanent deletion. Verify recall and caches follow policy and original connected files remain untouched.

Also run the known same-name project query (`lyra-coder`), the local endpoint/model-selection question, a no-evidence case, a same-name ambiguity, and a multi-source synthesis. Read the resulting answers. Preserve failures as evidence; do not report a withheld biography as a successful biography or a citation-covered confusion as a correct explanation.

Publish a compact battle-test matrix covering the configurations actually exercised: search mode/source mix, free/keyed provider path, model/runtime settings, warm/cold state, query quality, latency, resource use, and known limitations. Separate synthetic repeatable tests from live network observations. Compare the working model baseline with a relevant compact installed candidate when evaluating pipeline changes; do not silently change the user's default based on one favorable query.

Use sanitized fixtures and public or synthetic content for committed artifacts and screenshots. Keep raw private sources, history, prompts, credentials, and hidden model reasoning out of published reports. Clearly mark integrations lacking credentials or platforms lacking a test environment as unverified rather than passed.

## 12. Definition of done and final handoff

The release candidate is ready only when:

- Search and indexing improvements are supported by before/after evidence, the large-index responsiveness problem has been investigated and meaningfully addressed, and critical correctness cases remain protected.
- Free search works through the shipped configuration, and provider infrastructure works through Settings, persistence, routing, failures, and diagnostics—not only an interface definition.
- Users can save complete or selective knowledge from the rendered experience, manage it in the new Collections workspace, and use it in later grounded queries.
- Existing saved data upgrades safely; new data survives restart/export/import; deletion and source-scope rules behave as documented.
- Answer/source rendering, provenance, privacy boundaries, cancellation, and failure states hold through the complete journey.
- The local application has been rebuilt and exercised with the existing AI runtime; documentation and the static website describe the implemented product accurately.
- Required automated checks and actual browser/live-query checks have run. Remaining uncertainty is explicit, with no fabricated coverage, performance, or compatibility claims.

Finish with a reviewable branch and coherent implementation, a concise architectural decision record, migration/recovery instructions, updated user/developer docs, release notes, UI evidence, reproducible benchmark artifacts, and a release report. Include exact checks run, observed results, final local deployment/configuration state, known limitations, and the steps for publishing the release and static site through the project's workflow.

If an unavailable credential, external outage, or missing platform prevents one verification, complete the independent work and label that verification accurately. If a core requirement still fails, state that the release candidate is not ready and identify the concrete remaining problem. Do not end with a broad to-do list disguised as completion.

The standard is a product someone can install, search with, trust enough to inspect, and use to build a durable personal body of knowledge. Deliver that experience with evidence.
