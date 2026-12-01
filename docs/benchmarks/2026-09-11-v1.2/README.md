# KeepIndex v1.2 Benchmark Report

This document records the performance, memory usage, endpoint responsiveness, and retrieval characteristics of KeepIndex v1.2 compared against the v1.1 baseline (`b333cd7`).

## Test Conditions

All tests were executed on the same physical host under identical repository corpus constraints.

| Condition | Specification |
| :--- | :--- |
| Workstation Hardware | Windows/WSL2 workstation, 24 CPU cores, 31 GiB RAM, Linux x86_64 |
| Runtime Environment | Bun 1.3.10 |
| Baseline Commit | `b333cd7` (v1.1 in-memory local index) |
| Target Commit | `b9b7e2d` (v1.2 SQLite FTS5 persistent local index) |
| Synthetic Corpus | 8,000 Markdown files, 178,293,358 bytes, capped at 160,000 chunks (20 chunks per file) |
| Corpus Location | `~/.cache/keepindex-bench/corpus-160000` |
| Database State | Clean SQLite instance per run, isolated under `~/.cache/keepindex-bench/` |
| System Concurrency (Run 1) | Host workstation mostly idle |
| System Concurrency (Run 2, original) | Host workstation heavily loaded with three concurrent agent builds and test suites (superseded; see Run 2 rerun below) |
| System Concurrency (Run 2, rerun, commit `d45ea33`) | 1-minute load average 2.1-2.3 on 24 cores at measurement time (no other build/test process observed in `ps aux` during the indexing window); 5/15-minute averages still elevated (5.3-7.3) from unrelated build jobs that had just finished on the same host. Not a pristine idle window; reported honestly rather than relabeled as idle. |
| LLM Reachability | Health endpoint pointed at local Lemonade server; no inference executed during index harness |

## Before and After Comparison

The following table contrasts the v1.1 baseline (`b333cd7`) with v1.2 (`b9b7e2d` for Run 1, `d45ea33` for the Run 2 rerun) across an idle run and a quieter rerun of the previously load-contaminated run.

| Metric | Baseline (`b333cd7`) | v1.2 Run 1 (Idle) | v1.2 Run 2 (rerun, quieter host) |
| :--- | :---: | :---: | :---: |
| Startup latency | 1,057 ms | 1,056 ms | 1,093 ms |
| Idle resident memory (RSS) | 70 MiB | 74 MiB | 78 MiB |
| Full index duration | 38,397 ms (38.4 s) | 63,313 ms (63.3 s) | 84,300 ms (84.3 s) |
| Peak resident memory during index | 6,106 MiB | 135 MiB | 141 MiB |
| Resident memory after index | 6,074 MiB | 94 MiB | 101 MiB |
| Database size on disk | 349,749,248 bytes (349.7 MB) | 458,727,424 bytes (458.7 MB) | 458,735,616 bytes (458.7 MB) |
| Probe p50 during indexing | 6.2 ms | 50.2 ms | 113.9 ms |
| Probe p95 during indexing | 10,814.5 ms | 422.2 ms | 629.0 ms |
| Probe failures during indexing | 3 (out of 26) | 0 (out of 257) | 0 (out of 266) |
| Health p50 during indexing | 10,786.4 ms | 108.1 ms | 103.2 ms |
| Health p95 during indexing | 10,938.0 ms | 468.5 ms | 708.8 ms |
| Health failures during indexing | 3 (out of 4) | 0 (out of 69) | 0 (out of 82) |
| Warm local query p50 | 235.9 ms | 2.3 ms | 2.4 ms |
| Warm local query p95 | 1,358.6 ms | 9.2 ms | 12.1 ms |
| Warm query failures | 0 (out of 20) | 0 (out of 20) | 0 (out of 20) |
| Planted-fact retrieval top-1 accuracy | 5 / 5 (100%) | 5 / 5 (100%) | 5 / 5 (100%) |
| Refresh duration | 42,376 ms (42.4 s) | 2,238 ms (2.2 s) | 2,264 ms (2.3 s) |
| Peak resident memory during refresh | 12,537 MiB | 114 MiB | 118 MiB |
| Reader query p50 during refresh | 224.7 ms | 3.8 ms | 3.7 ms |
| Reader query p95 during refresh | 33,995.4 ms | 10.4 ms | 7.0 ms |
| Reader query failures during refresh | 0 (out of 19) | 0 (out of 8) | 0 (out of 11) |

Raw data: `v1.2-b9b7e2d-160k-run1.json` (Run 1), `v1.2-d45ea33-160k-run2-rerun.json` (Run 2 rerun). The original, load-contaminated Run 2 (`v1.2-b9b7e2d-160k-run2-loaded.json`: 104,437 ms index, 189.9 ms probe p50, 953.8 ms health p95) is kept for the record rather than deleted, since it is still the correct number under genuine heavy contention.

## Comparison of Run 1 and the Run 2 rerun

The two v1.2 benchmark runs evaluated the same codebase on the same machine under different host conditions:

1. Run 1 was captured while the workstation was largely idle. Background full indexing required 63.3 seconds, probe p50 was 50.2 ms, and health p95 stayed within budget at 468.5 ms.
2. The Run 2 rerun was captured after the three concurrent agent builds from the original Run 2 had finished; `ps aux` showed no other build or test process active during the indexing window, but the 5/15-minute load averages were still elevated from that recent activity. Indexing wall time was 84.3 seconds (between Run 1's 63.3 s and the original Run 2's 104.4 s), probe p50 was 113.9 ms, and health p95 was 708.8 ms.

Resident memory remained tightly bounded (141 MiB peak) and zero requests failed across Run 1 or the Run 2 rerun, consistent with the original (superseded) Run 2.

## Architecture and Design Evolution

Initial indexing wall time increased from 38.4 seconds in v1.1 to 63.3 seconds in v1.2 (and 104.4 seconds under heavy host load). This increase represents a conscious design trade-off that reduced memory consumption by 45x to 110x and eliminated event loop stalls.

### The v1.1 Bottlenecks

In v1.1, the local index held every chunk in process memory alongside in-memory term-frequency maps. During initial indexing, resident memory grew beyond 6.1 GiB. On subsequent refreshes, the engine rebuilt the entire chunk structure in a single transaction, causing resident memory to double to 12.5 GiB. Because the entire dataset was processed synchronously, the JavaScript event loop blocked for tens of seconds. As recorded in the baseline run, health checks timed out with 10.9-second maximum latencies and multiple dropped requests.

### The v1.2 Storage Engine

The architecture implemented in `server/local-index.ts` addresses these failure modes through four design decisions:

1. **Persistent SQLite storage with FTS5 candidate filtering**: Chunks are stored durably in the `knowledge_chunks` table and indexed using SQLite's FTS5 full-text engine. Queries no longer scan the entire 160,000-chunk corpus in JavaScript memory. Instead, SQLite retrieves a bounded candidate pool via FTS5 BM25, and KeepIndex ranking rules evaluate only those candidates. Warm local query latency improved from 235.9 ms p50 down to 2.3 ms p50.
2. **Incremental manifest-driven refreshes**: A dedicated `knowledge_files` manifest table tracks the size, modification timestamp, content hash, and chunk count of every indexed file. Unmodified files skip re-chunking and re-indexing entirely, which reduced refresh duration from 42.4 seconds down to 2.2 seconds.
3. **Bounded transaction batching**: File extraction and chunk persistence occur in committed batches bounded at 48 files or 2,400 chunks (`batchFiles = 48`, `batchChunks = 2400`).
4. **Cooperative event-loop yields**: After each batch is committed, the indexing worker yields control to the Bun event loop via `yieldToEventLoop()`. Concurrent HTTP requests and health checks execute without being starved, dropping health check latencies during indexing from 10,786.4 ms down to 108.1 ms.

## Harness Anomaly

In both v1.2 benchmark runs, the three observation loops (probe, health, and memory) ceased being scheduled at the exact millisecond the index job completed. Their last recorded timestamps coincided to within 200 ms. The loops remained unscheduled for more than 20 seconds, even while an independent watchdog timer created afterwards fired normally. Replacing `Bun.sleep` with standard `setTimeout` calls did not resolve the behavior.

To prevent benchmark hangs, the harness bounds the join operation at 20 seconds (`JOIN_TIMEOUT_MS = 20_000`) and calls `process.exit(0)` after writing the JSON report. All samples collected prior to the stall are mathematically valid. The stall occurred strictly within the benchmark harness process, not inside the KeepIndex server process. The server answered all external curl requests in under 20 ms during the harness stall. The root cause remains unexplained.

## Target Threshold Evaluation

The target performance metrics established for v1.2 were evaluated against each run:

| Objective | Target Threshold | v1.2 Run 1 (Idle) | v1.2 Run 2 (rerun, quieter host) | Status |
| :--- | :---: | :---: | :---: | :---: |
| Endpoint acknowledgement | p50 < 100 ms | 50.2 ms | 113.9 ms | Met in Run 1; modestly exceeded in the Run 2 rerun despite a quieter host, consistent with residual contention |
| Warm local retrieval at 160k | p95 < 1,000 ms | 9.2 ms | 12.1 ms | Met in both runs |
| Health responsiveness during index | p95 < 500 ms | 468.5 ms | 708.8 ms | Met in Run 1; exceeded in the Run 2 rerun, though well below the original loaded run's 953.8 ms |

## Collections Latency Benchmark

The Collections subsystem was evaluated using `scripts/bench-library.ts` against an isolated KeepIndex instance populated with 2,500 synthetic saved items distributed across 40 collections and 60 tags. Each synthetic item contained a 2 to 6 KB Markdown document with citations and 2 to 4 evidentiary source records.

Data source: `docs/benchmarks/2026-09-11-v1.2/library-2500.json`

| Operation | Sample Count | p50 Latency | p95 Latency | Max Latency | Failures |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Single item save (`POST /api/library/items`) | 50 | 23.7 ms | 61.7 ms | 78.3 ms | 0 |
| List first page (`GET /api/library/items?limit=50`) | 50 | 8.3 ms | 16.2 ms | 17.2 ms | 0 |
| List with text filter (`GET /api/library/items?limit=50&q=...`) | 50 | 44.7 ms | 68.9 ms | 84.4 ms | 0 |
| Recall candidate search (`POST /api/library/recall`) | 30 | 15.1 ms | 55.8 ms | 59.8 ms | 0 |
| Item detail fetch (`GET /api/library/items/:id`) | 50 | 1.7 ms | 6.6 ms | 10.6 ms | 0 |
| Export preview (`GET /api/library/export/preview`) | 30 | 142.9 ms | 1,851.0 ms | 1,877.8 ms | 0 |
| Server health during 200-item bulk import | 1 | 4,257.4 ms | 4,257.4 ms | 4,257.4 ms | 0 |

### Bulk Ingestion Characteristics

Populating the initial 2,500 items required 39,618 ms (39.6 s), representing an ingestion throughput of 63.1 items per second. The resulting SQLite database occupied 50,028,544 bytes (47.7 MB) on disk. A subsequent 200-item bulk import completed in 3,921 ms without error.

## Retrieval and Answer Quality

The five-case live correctness corpus was executed twice using `bun run test:corpus` against the running local server. Run 1's log is preserved in `correctness-corpus.txt`; it was attributed at the time to Lemonade having Context-1 loaded instead of the intended model. Run 2 reran the identical corpus with the intended runtime confirmed via `GET /api/health` immediately before and after (`aiConnectionId: "configured"`, `activeModel: "Gemma-4-26B-A4B-it-MTP-GGUF"`); its log is `correctness-corpus-run2.txt`.

### Corpus Execution Summary

Both runs resulted in 0 of 5 passing cases, with the same failure signature:

| Case ID | Category | Mode | Run 1 latency | Run 2 latency | Web Sources | Local Sources | Outcome (both runs) |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `world-seasons` | world-knowledge | ai | 48.7 s | 35.9 s | 9 | 3 | FAIL (`no_evidence`, 0% coverage) |
| `recent-bun-release` | timely-recent | ai | 17.3 s | 18.0 s | 7 | 5 | FAIL (`no_evidence`, 0% coverage) |
| `http-retry-after` | tricky-complex | ai | 18.7 s | 10.5 s | 9 | 3 | FAIL (`no_evidence`, 0% coverage) |
| `research-chunking` | deep-research | research | 157.2 s | 84.5 s | 9/10 | 9/8 | FAIL (`no_evidence`, 0% coverage) |
| `fusion-anthropic-agents` | local-web-fusion | ai | 30.3 s | 17.8 s | 8 | 2 | FAIL (`no_evidence`, 0% coverage) |

### Failure Analysis

Every query in both runs retrieved candidates from web and local sources, but every generated answer failed the grounding verification phase, with an identical symptom regardless of which model was active:

1. **Zero citation coverage is a model-instruction-following gap, not a wrong-model or harness artifact.** All answers were scored with 0% citation coverage. `docs/validation/2026-09-11-v1.2-citation-diagnosis.md` isolates the cause with a controlled comparison: the same retrieval, the same source pack, and the same system prompt (which already instructs `[n]`/`[Ln]` citations in four places) sent to three runtimes. Both installed local models (`Gemma-4-26B-A4B-it-MTP-GGUF` and `Gemma-4-E4B-QAT`) write fluent, often factually correct prose but emit zero `[n]`/`[Ln]` markers under their current Lemonade sampling settings (`--temp 1.0 --top-p 0.95`). A larger remote comparison model (remote OpenAI-compatible gateway, `dynamo/ornith-1.5-35b-a3b`, opt-in only, not a proposed default) reaches 83% citation coverage on the identical request. The server's grounding gate is behaving correctly; the gap is local-model citation-format compliance.
2. **Missing local fixtures**: The `research-chunking` case failed partly because the expected file `Evaluating Chunking Strategies for Retrieval.md` was not present in the local vault index, in both runs.
3. **Omitted answer patterns**: The responses did not output the specific expected keyword patterns, regex formulations, or citation tokens expected by the harness assertions, in both runs.
4. **Secondary finding**: even the 83%-coverage remote-gateway comparison run stayed `weak`, because evidence validation flagged the user's own restated "as of 2026-08-28" date as an unsupported literal claim. That looks like a narrower false positive in literal-claim matching, logged in the diagnosis doc as a follow-up, not fixed here.

This is a release-blocking gap for the local-default experience: per `docs/CLAUDE-CODE-V1.2-HANDOFF.md` §12, `bun run test:corpus` failing against the documented local runtime means the release candidate is not ready on answer fidelity until either a local model/sampling configuration reliably emits citation markers, or KeepIndex enforces the format independently of model compliance (e.g. a citation grammar/constrained decoding pass, or a repair step that re-prompts on zero-citation output before presenting the answer).
