# KeepIndex v1.2 — weekend handoff

Updated September 11, 2026 (America/Chicago; final validation timestamps extend into September 12 UTC).

**The user asked to stop here, commit, and resume later. v1.2 is not a release candidate and has not been released.** This file replaces the stale handoff that said the live journey, security tests, and recall-quality set had never run.

## Read first

1. [Release report](RELEASE-CANDIDATE-REPORT-1.2.md): authoritative current results and release verdict.
2. [Citation/root-cause investigation](validation/2026-09-11-v1.2-citation-diagnosis.md): read the later investigation and integrated outcome as well as the historical comparison. Its original categorical claims about zero citations and a correct pipeline were superseded.
3. [Live journey report](validation/2026-09-11-v1.2-journey.md): actual step results, manual answer reviews, and remaining limits.
4. [Acceptance contract](CLAUDE-CODE-V1.2-HANDOFF.md), especially §§11–12.

## Commits and scope

Branch: `release/v1.2`.

- `ce1cdde` — local model tiers, grounded follow-ups, evidence repairs, live harness fixes, security/recall tests.
- `1c339c2` — release/validation reports, sanitized evidence, release notes, upgrade documentation, and benchmark completion.
- This handoff is committed separately after those commits. Implementation and validation work are already committed; do not reconstruct them from a scratch directory or redo completed sprint items.

The user expanded **v1.2 itself** to include tiered local intelligence and a frontend/backend follow-up redesign. Both are implemented. Do not silently move them to a later release or substitute a remote model to make local validation pass.

No release tag, GitHub release, push, or static-site deployment was performed during this completion session. Publication remains conditional on the release gates actually passing.

## Preserve the local runtime

Before changing code, inference settings, or the running app, confirm:

```bash
curl -s http://localhost:5173/api/health
```

Required selection:

- Connection: **`configured`**, local Lemonade.
- Default model: **`Gemma-4-26B-A4B-it-MTP-GGUF`**.
- Local Lemonade API from the host: `http://localhost:13305/api/v1`.

If application selection drifted, restore it:

```bash
curl -s -X POST http://localhost:5173/api/ai/connections/select \
  -H 'Content-Type: application/json' -d '{"id":"configured"}'
curl -s -X POST http://localhost:5173/api/models/select \
  -H 'Content-Type: application/json' -d '{"model":"Gemma-4-26B-A4B-it-MTP-GGUF"}'
```

Model selection does not necessarily load the backend. Original effective Lemonade settings were restored and verified: ROCm, `ctx_size=262144`, and:

```text
--min-p 0.0 --parallel 4 --repeat-penalty 1.0 --spec-draft-n-max 2 --spec-type draft-mtp --temp 1.0 --top-k 20 --top-p 0.95
```

[Final runtime snapshot](validation/2026-09-11-v1.2-journey/runtime-final.json) records the last verification, not a guarantee the weekend runtime is still running. Temporary no-speculation, single-slot, and sampling experiments did not establish a passing default. Do not repeat those as though untried, or attribute the failure solely to speculative decoding without isolating it.

## What is already verified

| Check | Last result |
| --- | --- |
| Full unit/integration suite | **794 passed**, 0 failed; 3,599 assertions, 68 files |
| Production build / TypeScript | Passed; final implementation deployed to the local container |
| Browser suite | **13 passed** with `bun run test:e2e --workers=2` |
| Doctor | Ready |
| Website check/build | Passed; 58 checked files, seven pages |
| Security completion | 17 new security tests passed |
| Saved recall quality | Recall@5 1.000, MRR 1.000 on the labeled 30-item set |
| Quieter 160k benchmark rerun | Completed and documented; the old loaded run is retained |
| Final unchanged corpus | **0/5**, on the required default, with no saved sources in any pack |
| Live browser journey | All nine steps and all five named queries executed; not a fully passing journey |

Do not treat a high citation score as a correct answer. The final corpus had coverage **100%, 100%, 100%, 44%, 100%** while failing all five cases. An intermediate 2/5 was rejected manually because HTTP cited a saved corpus fixture and research omitted requested analysis. The fixture-admission gap was fixed. Corpus questions, expectations, and the 80% threshold were not changed.

## Next work, in order

1. **Resolve local answer fidelity with a controlled reproduction.** Start from [the final corpus JSON](validation/2026-09-11-v1.2-journey/corpus-final.json) and the persisted `/api/queries/:requestId` records if still retained. The problem now includes missing required facts, false claims that supplied evidence is absent, wrong subjects, and unsupported citations—not just missing brackets. One earlier chunking response included Bun content from the preceding independent query although none of its stored excerpts mentioned Bun (`corpus-research-chunking-1789172398114-5b83c9a8`). Similar stale-subject behavior was observed in direct backend probes. Investigate request/template/cache/backend state with controlled independent prompts and one variable changed at a time; the upstream cause is not conclusively isolated. Further constrained or structured synthesis/repair must preserve substantive answers and actual source support. A larger number of brackets is insufficient.
2. **Revalidate the unchanged corpus after a substantive fix.** Run `bun run test:corpus --json`, confirm each persisted `actualModel`, and read the answers against their cited excerpts. The final failures were: seasons omitted angle/mechanism; Bun invented dates and was withheld; HTTP substituted client advice for the server requirement and omitted precise value forms; research had 44% coverage; fusion omitted distinctions, tradeoffs, and provenance analysis. Keep the default-model gate independent of optional tier routing.
3. **Finish live quality validation for the expanded features.** Tier routing and frontend/backend conversation mechanics pass automated tests, but local answer quality is unproven. Quick `Gemma-4-E2B-QAT` returned “Unknown” for a documented fact. Deep `Qwen3.8-27B-GGUF` reached thinking mode, first timed out at three minutes, then used its response budget entirely on reasoning after 318.8 seconds even with a ten-minute allowance. The mappings remain in Settings with routing **disabled**. Validate useful grounded answers and latency before enabling Auto. For follow-ups, test a real accepted root followed by a short contextual question and a deeper refinement; verify fresh evidence and original citation targets. The prior live continuation probe stopped at a withheld root, so no live multi-turn quality pass is claimed. Never fabricate a successful parent to bypass that guard.
4. **Rerun the complete live journey and manually review all five named answers.** Seven operational steps passed: indexing, full/passage saves, presets/export, organization, reload/restart, saved-only offline recall, and evidence/deletion lifecycle. Step 1's RFC paraphrase was rejected by an overly strict assertion before the preview opened; that assertion is corrected, but no new full passing traversal was claimed. Step 6 was withheld. Lyra invented a timestamp in the full run; the literal validator now checks full ISO timestamps, and a later focused Lyra run passed version/features without a date claim. Endpoint/model explanation and no-evidence refusal passed. Mercury attributed Orchard release history to Mercury despite citations; Orchard synthesis was withheld. Preserve these distinctions when updating the report.
5. **Only after the release gates pass, cut the release.** Update the release report, notes, and upgrade documentation from actual results. Follow README/UPGRADE/release notes for v1.2.0, then [the static-site release workflow](../website/keepindexing/deploy/RELEASE-STEPS.md), including the GitHub Pages workflow (`.github/workflows/pages.yml`) and its public-URL smoke checks. The user's conditional authorization to release already exists; it does not override the requirement to pass the local validation gates.

## Commands and operational details

Full live journey:

```bash
KEEPINDEX_LIVE_URL=http://localhost:5173 \
  bunx playwright test --project=live --workers=1 --reporter=line
```

The journey **restarts KeepIndex and temporarily disables public providers**. Do not run it alongside the corpus or other live model probes. `KEEPINDEX_LIVE_STEP` and `KEEPINDEX_LIVE_IDS` support focused debugging; a focused pass is not a full-journey pass. The regular browser suite stalled when run at high concurrency alongside builds; the isolated two-worker run passed. Avoid that contention instead of loosening assertions.

Docker's configured `desktop.exe` credential helper was unavailable in this shell. A temporary sanitized Docker config in a scratch directory (`DOCKER_CONFIG=<scratch-dir>/keepindex-docker-config docker compose ...`) worked around it; it may not survive until the next session. Do not overwrite the user's Docker configuration. Do not run `docker compose down -v`.

The three synthetic source files are in `/home/user/keepindex-journey`; a gitignored machine-local `compose.override.yml` mounts that directory read-only. The fourth knowledge resource indexes that folder. All three files and provider settings were restored. **17 tracked synthetic validation saves were moved reversibly to Trash**, restoring active Collections to the initial zero-item state. Do not restore bad validation answers into active recall or delete unrelated user data. A fresh full journey creates its own saved fixtures.

Artifacts are committed under `docs/validation/2026-09-11-v1.2-journey/`; its README explains provenance. Numbered screenshots come from multiple attempts, and filenames are reused by reruns. `follow-up-synthetic.png` uses mocked answers and is UI evidence only. Preserve useful captures before rerunning. Do not commit unrelated private excerpts, raw local paths, hidden reasoning, or secrets. A scratch directory holds additional working captures but is not durable handoff storage.

Brave live API verification remains unavailable without a key. Testing covered the WSL2 Docker workstation, not every native OS. The documented Bun benchmark observation-loop stall remains unresolved and was not a server responsiveness failure.
