# KeepIndex v1.2 Release Candidate Report

## December 1, 2026 validation on the PanStudio branch

Runtime: Docker Desktop on a Windows/WSL2 workstation, the full Compose stack (KeepIndex and SearXNG), the maintainer's Obsidian vault mounted read-only (2,233 files, 29,891 chunks indexed), and the maintainer's remote LiteLLM gateway selected as the AI connection with `dynamo/gemma-4-26b-a4b-it` for answers and `dynamo/text-embedding-nomic-embed-text-v2-moe` for embeddings. The September local Lemonade default was not re-measured. No vault content is recorded in this repository.

| Check | Result |
| --- | --- |
| `bun run test` | **813 pass, 0 fail** |
| `bun run typecheck` | Passed |
| `bun run test:e2e --workers=2` | **14 passed**, including a new regression for the omnibar history overlay |
| Full live journey (`--project=live`) | **Passed: all nine steps and all five named queries** in one traversal (1.9 min) |
| Website `npm run check` / `npm run build` | 0 errors; 7 pages; GitHub Pages workflow added |
| `bun run test:corpus` (unchanged questions, expectations, 80% threshold) | 0/5 before fixes; 2–4/5 per run after them. Last five runs: seasons 4/5, Bun 5/5, HTTP 4/5, research 2/5, fusion 0/5 |

Fixes behind these numbers: LiteLLM ignores `chat_template_kwargs`, so a disabled thinking switch now also travels as `reasoning_effort: "none"` once the gateway identifies itself; Ask synthesis lists the question's own parts and must answer each in the question's terms, define named forms, state how a source-use limit was applied, and keep section names out of citation brackets; the literal gate treats the question's cutoff as a premise inside `Unknown:` and `Task premise:` statements and binds each literal to the citation of its own sentence; embedding models stay on the connection that configured them; the shared index budget is sized for FTS5 (40,000 files, 250,000 chunks) and a full budget refuses a new resource instead of silently indexing nothing; the omnibar history dropdown no longer covers the Collections scope menu.

Manual reading of the remaining corpus failures: fusion answers consistently state that the saved clipping and the live page are not independent corroboration, using phrasings such as "not treated as independent corroboration" or "non-corroborating", and report no substantive disagreement in words the harness regexes do not accept. Research variance comes from retrieval: some runs receive fewer than five web sources from SearXNG or do not admit the vault's chunking note, and one run fell below the 80% coverage gate. The harness was not changed to accept these answers.

Verdict: the operational journey, unit, browser and website gates pass; the unchanged corpus does not yet pass 5/5. Cutting v1.2.0 with this limit documented, or holding it for further retrieval work on the research case, is the maintainer's decision.

Branch `release/v1.2`, implementation committed as `ce1cdde`, continued from `d45ea33`. Acceptance contract: `docs/CLAUDE-CODE-V1.2-HANDOFF.md`. The user expanded v1.2 to include local model tiers and a frontend/backend follow-up redesign.

## Bottom line

**Not a release candidate. The v1.2 release has not been cut.** The latest unchanged `bun run test:corpus` is **0/5** on `configured` / `Gemma-4-26B-A4B-it-MTP-GGUF`. Citation brackets now appear, but missing requested facts, wrong-topic content, and invalid attribution remain. The live browser journey has finally executed all nine steps and all five named queries. Most Collections operations passed, while answer-quality failures remain. No tag, GitHub release, push, or static-site deployment was performed during this completion session.

The original report overstated the absence of citations, understated pipeline defects, and incorrectly described the save toast. Those findings are superseded below and in the [updated diagnosis](validation/2026-09-11-v1.2-citation-diagnosis.md) and [complete journey report](validation/2026-09-11-v1.2-journey.md).

## Verification

| Check | Result |
| --- | --- |
| `bun run test` | **794 pass, 0 fail**, 3,599 assertions, 68 files. The final timeout/strict-repair adjustments also passed focused route/repair tests. |
| `bun run build` / TypeScript | Passed; production Docker image rebuilt and deployed locally. |
| `bun run test:e2e --workers=2` | **13 passed**, including original citation targets in follow-ups. A concurrent build/full-suite run first stalled all browser pages during loading; the isolated two-worker run completed in 11.8 seconds. |
| `bun run keepidx doctor` | Ready: KeepIndex, SearXNG, and local AI endpoint reachable. |
| Website check/build | 58 files, no errors/warnings/hints; seven static pages built. Deployment withheld because the release gate failed. |
| `bun run test:corpus` | **0/5** on the documented local default; unchanged questions, expectations, and 80% coverage threshold. |
| Full live browser traversal | All nine steps and five named queries executed. Seven operational steps passed; mixed-answer/preview verification was partial, and saved-scope answering failed. Detailed manual verdicts below. |
| Collections recall quality | Recall@5 1.000 and MRR 1.000 on the labeled 30-item set. |
| Security and benchmark work | Prior-session security gaps verified; quieter 160k-chunk rerun retained below. |

## Changes completed

- **Optional local intelligence tiers:** settings select advertised Quick, Balanced, and thinking-capable Deep models. Auto uses the query and mode to route focused lookups, explanations/comparisons, and deeper synthesis/research. Users can override a tier or retain Selected model. Routing preserves the active connection and global default, rejects unavailable configured tiers, and keeps ordinary Auto follow-ups on their conversation model. No remote fallback was added.
- **Conversation-aware follow-ups:** the backend resolves up to eight accepted persisted query IDs, expands retrieval from user-authored questions, and treats prior answers as context rather than evidence. The frontend retains expandable prior turns with original citation mappings, a multiline follow-up field and topic context, and continuation behavior for related questions, Simplify, ELI5, and Go Deeper. Conversation state is session-local; page reload begins a new conversation.
- **Evidence repair and retrieval:** zero-marker Ask drafts receive one bounded source-aware repair. Citation identifiers, lexical support, length, structure, and coverage still gate acceptance. GitHub release-list hydration respects explicit date cutoffs and separate cache keys; hydration replaces stale snippets and is followed by reranking. Mixed local/public retrieval preserves the private subject and avoids treating a later `Retry-After` clause as a release project. Ordinary factual answers exclude local and saved evaluation fixtures. Exact user-supplied as-of framing is distinguished from asserted publication dates. Manual Lyra review then exposed a word-boundary bug that skipped ISO timestamps; full timestamp literals are now checked, with a regression covering invented dates and times.
- **Live defects and harness fixes:** provider PATCH preserves inherited settings; save detection identifies the dismissible global toast; sequential journey steps share one page; saves use returned IDs; preset, move/link, organization-rerun, restart, same-request offline inspection, and cleanup assertions now exercise actual state.

## Local corpus: numbers and manual reading

Final run: September 12, 00:32:59–00:35:14 UTC (September 11 in America/Chicago). [Final command JSON](validation/2026-09-11-v1.2-journey/corpus-final.json); [earlier command text](validation/2026-09-11-v1.2-journey/corpus-final.txt) is retained separately. The final run includes the timestamp guard and zero active saved fixtures. Every persisted actual model is the required Gemma default.

| Case | Coverage | Outcome and substantive limitation |
| --- | ---: | --- |
| World/seasons | 100% | Harness failed. Explains axial tilt generally, but omits its angle and the solar-angle/day-length mechanism required by the question. |
| Recent Bun release | 100% | Withheld. Falsely claimed that the release record was absent and gave unsupported release dates; missed the required version/tag/post date. |
| HTTP Retry-After | 100% | Harness failed. Substituted client-side “Should” advice for the question about the server's 429 obligation. Gave generic seconds/date forms without the required syntax and non-negative integer constraint. |
| Research/chunking | 44% | Withheld below the unchanged 80% gate. Did not deliver the full requested comparison or adequate claim support. |
| Local/web fusion | 100% | Harness failed. Named five patterns but omitted precise workflow/agent distinctions, latency/cost tradeoffs, the complexity criterion, and independent-origin/staleness analysis. |

An intermediate **2/5** was rejected as release evidence. HTTP cited a saved copy of the correctness fixture; research passed text checks while missing substantive comparisons and including unsupported inferences. The saved-fixture gap was then fixed. A subsequent earlier 0/5 run included Bun content in a chunking answer even though none of its stored source excerpts mentioned Bun, and invalid citation namespaces in fusion; these failures remain in the diagnosis rather than being erased by the final rerun. No answer has been accepted for release merely because it receives a high coverage score.

Disabling speculative decoding, reducing slots, and trying different sampling/thinking settings did not establish a reliable default. The original local runtime was restored. The remaining failure requires further local inference and claim-support work; changing only the coverage threshold, using a remote model, or marking the partial scores green would not satisfy acceptance.

## Actual live journey

The final complete traversal ran September 12, **00:22:14–00:24:48 UTC**, on the required local default with original runtime settings. It passed indexing, full/selected-passage saves, four retention presets plus export, organization, reload and container-restart persistence, saved-only answering with public providers disabled, and the missing-file/archive/trash/restore/permanent-delete lifecycle. The source files and providers were restored.

Step 1 correctly gave the synthetic port and release change, but a newly added exact-word assertion rejected its RFC paraphrase before opening the preview. That assertion has been corrected; it is not relabeled as a passing full traversal. Citation previews had opened in earlier real runs. Step 6's include answer was withheld; include/exclude behavior passed in an earlier run but is not reliable answer-quality evidence.

Manual named-query verdicts: **endpoint/model explanation passed this run; no-evidence refusal passed; Lyra failed with an invented publication date; Mercury failed by attributing Orchard release history to Mercury; Orchard multi-source synthesis was withheld.** The runner initially counted Mercury as passed; manual review overrides that result and the assertion now rejects the observed wrong subject. A subsequent focused Lyra rerun after the timestamp guard passed version/features with no publication-date claim; that focused pass does not replace the full traversal verdict. The detailed report preserves both test defects and model failures without conflating them.

A separate live follow-up probe could not progress past its root: the default claimed the Orchard config was absent despite three matching sources. Automated frontend/backend continuation behavior passes; reliable live multi-turn answer quality is not claimed.

## Local tier validation

The optional workstation configuration uses `Gemma-4-E2B-QAT` (Quick), the required Gemma 26B default (Balanced), and `Qwen3.8-27B-GGUF` (Deep), all advertised/downloaded on the same local Lemonade connection. These are explicitly tested choices, not shipped application defaults. The ordinary selected-model corpus does not invoke tier routing. After these failed quality probes, the mappings were retained in Settings with tier routing disabled.

- Quick routing reached **Gemma-4-E2B-QAT**, but the factual lookup returned “Unknown” without citations and was withheld (11.4 seconds including load/retrieval). It is not established as a reliable quick-answer default.
- Deep routing reached **Qwen3.8-27B-GGUF** with thinking enabled, but its initial request hit the existing three-minute inference timeout. Deep now has a bounded ten-minute inference allowance while remaining cancellable. The subsequent probe ran for **318.8 seconds**, exhausted its output budget entirely in reasoning, and returned no answer (`interrupted`). The routing and thinking flag worked; usable deep-answer quality did not. [Initial tier probes](validation/2026-09-11-v1.2-journey/tiers-initial.json), [longer deep probe](validation/2026-09-11-v1.2-journey/tier-deep-final.json).

## Final deployment and data state

- [Final health/runtime snapshot](validation/2026-09-11-v1.2-journey/runtime-final.json): status `ok`, health score 93 (partial public-engine coverage); SearXNG and local AI reachable.
- Live app: `http://localhost:5173`; connection **configured**, scope **local**; default model **Gemma-4-26B-A4B-it-MTP-GGUF**.
- Lemonade: ROCm llama.cpp; default model context 262,144; original arguments `--min-p 0.0 --parallel 4 --repeat-penalty 1.0 --spec-draft-n-max 2 --spec-type draft-mtp --temp 1.0 --top-k 20 --top-p 0.95` restored.
- Existing knowledge resources and Docker database volume retained. The fourth resource is the task's synthetic Orchard folder through a machine-local read-only `compose.override.yml` mount. Three fixture files restored and indexed.
- **17 tracked synthetic validation saves moved to Trash**, reversibly, after the final journey so bad generated validation answers do not contaminate later recall. Active Collections returned to the initial zero-item state. The spec permanently deleted only its own selected-passage fixture while verifying shared evidence survived.
- Published evidence omits unrelated private source excerpts and paths and hidden reasoning. Raw working captures remain outside the repository.

## Security review completion (item 3)

The interrupted review pass left import caps/`__proto__` rejection, export redaction, and the SearXNG SSRF guard implemented but unverified, with no `server/security-v12.test.ts`. That file now exists (17 tests, all passing) and actually exercises the gaps end to end rather than re-asserting what `cors-policy.test.ts` already covered:

- `validateLibraryImport`: rejects `__proto__`/`constructor`/`prototype` keys at any depth (verified with real `JSON.parse`'d attack strings, not JS object literals, since the latter can't even construct the attack), the 5,000-entry array cap, the 32-level depth cap, per-field string caps, and the 3 MB aggregate cap (using a payload that stays under every per-field cap to isolate the aggregate check) — both as direct unit calls and through `POST /api/library/import` and `/api/library/import-legacy`, confirming `Object.prototype` is never polluted.
- Export redaction: a saved item with a secret-looking query parameter (`api_key=...`) in a cited web URL and a fake `Authorization: Bearer ...` string in its trail now round-trips through `GET /api/library/export` (both JSON and Markdown) with the secret stripped and the rest of the URL/content intact, and confirms `runtime` is omitted unless both `runtime` and `trail` are explicitly requested.
- SSRF guard: every malicious SearXNG URL (link-local metadata address, LAN IP, remote host, `file://`, `ftp://`, embedded credentials, query string, fragment) is rejected by `PATCH /api/search/providers/searxng` with the stored config provably unchanged afterward, and a direct test on `updateProviderConfig` confirms it throws without mutating its input store. A companion test proves the ordering property that actually matters: a malicious PATCH can never reach the store, so `POST /api/search/providers/searxng/check` has no way to ever target an attacker-chosen endpoint.

All 17 passed. The initial security-completion run was 774/0 with a clean typecheck; the final expanded suite totals are in the verification table above.

## Saved-knowledge recall quality (item 4)

`server/recall-quality.test.ts` is a labeled 30-item Collections set (20 meant to be found, 10 exercising the four exclusion rules), run through the real `library.saveItem`/`createNote`/`recall` path against an isolated in-memory SQLite instance, not a mock. Results, gated at ≥0.9 for both metrics:

| Metric | Value |
| --- | :---: |
| Recall@5 | 1.000 (20/20) |
| MRR | 1.000 |

All four exclusion rules hold against the real `recall()` query: archived items drop out by default and return with `includeArchived: true`; trashed items never return even with `includeArchived: true`; a `failed_draft` item never returns even though its row status stays `active`; a `local-pointers`-only item (no retained excerpt) never returns for its own unique fact, because no excerpt text was ever indexed for it.

Full numbers, including the pre-existing deterministic web-retrieval (`retrieval.bench.test.ts`) and real-shaped fused-evidence (`retrieval.real-shaped.test.ts`) benchmarks, are in `docs/benchmarks/2026-09-11-v1.2/quality.md`.


## 160k-chunk index benchmark, quieter rerun (item 5)

The original "Run 2" in `docs/benchmarks/2026-09-11-v1.2/README.md` was captured under three concurrent agent builds. This session reran it (commit `d45ea33`) after those builds finished; `ps aux` showed no other build/test process active during the indexing window, though 5/15-minute load averages were still elevated from the recently finished activity (reported honestly rather than relabeled "idle"). Indexing wall time was 84.3 s (between Run 1's idle 63.3 s and the original Run 2's loaded 104.4 s); probe p50 113.9 ms, health p95 708.8 ms; zero request failures; resident memory stayed at 141 MiB peak. Full comparison table and raw JSON (`v1.2-d45ea33-160k-run2-rerun.json`) are in the benchmarks README. The original loaded run is kept for the record, not deleted.

The Bun 1.3.10 probe/health/memory observation-loop stall at the instant indexing completes (documented in the prior session as a harness anomaly, not a server issue) reproduced again in this rerun (`probesJoined: false`); still unexplained, still bounded by the harness's 20-second join timeout, still confirmed not to affect the server process itself (external curl requests continued answering normally during the stall in the prior session's investigation).


## Remaining release workflow

Brave live API calls remain unverified without a key; the adapter/conformance
checks passed. Validation covers this WSL2 Docker workstation, not every native
OS. Existing platform and benchmark limits remain documented.

Before cutting v1.2: obtain a genuine 5/5 corpus on the documented local runtime,
validate the named live answers and full journey with real attribution, and
resolve the local tier/continuation quality limits or explicitly scope them in
a validated release. Update this report only from those results. Then follow
README/UPGRADE/release notes, create the v1.2.0 tag and release, and deploy the
static site through the GitHub Pages workflow (`.github/workflows/pages.yml`),
including its documented public-URL smoke checks. These publication steps are
conditionally authorized by the user but their validation prerequisites have
not been met.
