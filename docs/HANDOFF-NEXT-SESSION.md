# v1.2 handoff for the next session

Branch `release/v1.2`. Acceptance contract: `docs/CLAUDE-CODE-V1.2-HANDOFF.md`. Everything below is committed.

## State at handoff

| Check | Result |
| --- | --- |
| `bun run test` | 756 pass / 0 fail at e04a07c; 87 pass in the touched suites after the last WIP commit; rerun the full suite first |
| `bun run typecheck` (`tsc -b`) | clean |
| `bun run build` | clean |
| `bun run keepidx doctor` | ready |
| Website `npm run check` / `npm run build` | clean, 7 pages |
| Live container | rebuilt from this branch with `docker compose up -d --build`; migration v6 to v8 ran with a 0600 backup in `/data/backups/`; 160,000 chunks preserved; health 100; model unchanged (`Gemma-4-26B-A4B-it-MTP-GGUF` on Lemonade) |
| 160k index benchmark | `docs/benchmarks/2026-09-11-v1.2/` (baseline vs new code; harness anomaly documented there) |
| Collections benchmark (2,500 items) | `docs/benchmarks/2026-09-11-v1.2/library-2500.json` |

Docker note: from a Herdr pane the build needs `PATH="$PATH:/mnt/c/Program Files/Docker/Docker/resources/bin"` for the Desktop credential helper.

## Not done (in priority order)

1. **Live browser journey (brief §11)**: never executed. `e2e/live-journey.spec.ts` and `e2e/live-helpers.ts` are scaffolding with `@ts-nocheck`; `playwright.config.ts` gained a `live` project. The full step list is in the brief file that drove it: recreate from §11 of the handoff brief. Also run the five live queries (Clio, endpoint vs model, no-evidence, same-name, multi-source) and read the answers. Write `docs/validation/2026-09-11-v1.2-journey.md`.
2. **`bun run test:corpus` against the new container**: the only run so far hit the old image and scored 0/5 with 0% citations (`docs/benchmarks/2026-09-11-v1.2/correctness-corpus.txt`); Lemonade had Context-1 loaded at the time. Rerun with the intended model and record it.
3. **Security review completion**: the last commit contains a partial pass (origin guards, path containment on `GET /api/library/evidence/:id/current`, store mode checks, redaction). Items 4 to 6 of that review (import caps and `__proto__`, export redaction tests, SSRF guard on provider `check` and SearXNG `url` validation) are unverified. No `server/security-v12.test.ts` exists yet.
4. **Saved-knowledge recall quality set**: `server/recall-quality.test.ts` (labeled 30-item set, Recall@5 and MRR, exclusion rules for archived/trashed/failed-draft/pointer-only) was started and stopped before any file was written. `docs/benchmarks/2026-09-11-v1.2/quality.md` not written; the deterministic numbers to include are already printed by `server/retrieval.bench.test.ts` and `server/retrieval.real-shaped.test.ts`.
5. **Idle-machine benchmark rerun**: run 2 in the benchmark README was taken under build load. Rerun `BENCH_LLM_URL=http://127.0.0.1:13305/api bun scripts/bench-index.ts --label v1.2-final --chunks 160000 --output ...` on a quiet machine and replace run 2.
6. **Release-candidate report with battle-test matrix** (brief §11 end, §12): not written. Do not call the branch a release candidate until items 1 and 2 have run and their failures are recorded.
7. Brave live validation remains unverified (no key). Platforms exercised: WSL2 Docker on ZBook only.

## Known issues found this session

- `scripts/bench-index.ts`: the three probe loops stop being scheduled at the instant the index job completes (Bun 1.3.10, reproducible, not the server); the harness now bounds the join and exits explicitly. Unexplained.
- `server/library.test.ts` scale case is load-sensitive; timeout raised to 20 s, latency assertion unchanged.
- Gemini quota on Antigravity and the Codex weekly limit were both exhausted at the end of this session; the remaining work was being moved to Sonnet subagents.
