# KeepIndex handoff

Updated December 23, 2026, for v1.4.1 on `main` in `panmorphic/keepindex`.

## Read first

1. [Release report](RELEASE-CANDIDATE-REPORT-1.2.md): the December 1 section is current; the September sections are history.
2. [AI connections](LOCAL-INFERENCE.md): local runtimes, LiteLLM gateways, embeddings and the thinking switch.
3. [Website deployment](../website/keepindexing/deploy/README.md): keepindex.ing on GitHub Pages.

## Current state

- v1.4.1 fixes local search for short technical terms and plain questions, and starts no provider after the request deadline. See [Release notes v1.4.1](RELEASE-NOTES-1.4.1.md).
- v1.4.0 numbers `keepindex_read` lines, reports editor-accurate line ranges, bounds every search attempt by its deadline so an unreachable host no longer hangs a question, and fixes `keepidx doctor` for a degraded instance. See [Release notes v1.4.0](RELEASE-NOTES-1.4.0.md).
- v1.3.0 adds agent access (`keepidx mcp` and the `pancode/` Agent Plugin), same-origin evidence labels, research web broadening, engine cooldowns and pacing, and self-explaining health. See [Release notes v1.3](RELEASE-NOTES-1.3.md).
- Correctness corpus on the gateway model, three runs: 3, 4 and 3 of 5 (10 of 15); retrieval 15 of 15. The remaining misses are answer completeness in the seasons and research cases.
- Pre-migration database backups are never tracked (`server/backups/` is ignored).

## Run the stack

```bash
cp .env.example .env            # set LLM_URL, LLM_API_KEY, LLM_MODEL, KEEPINDEX_EMBEDDING_MODEL
docker compose up -d --build
curl -fsS http://localhost:5173/api/health
```

Mount knowledge folders read-only in a machine-local `compose.override.yml` (see `compose.override.example.yml`), then add the container path in **Knowledge resources**. Saved connections in the data volume take precedence over `.env`; edit them in **Settings → AI connections**.

## Run the tests

Tests put fixture roots under `test-results/tmp` inside the checkout, or under `KEEPINDEX_TEST_TMPDIR` when set. That directory must be under `/home` or `/mnt`, because KeepIndex only indexes those roots.

## Run the correctness corpus

```bash
bun run test:corpus --model <model id>                         # full run: retrieval and answer checks
bun run test:corpus --retrieval-only --repeat 3 --save-packs <dir>  # stop at each source pack; no synthesis
bun run test:corpus --replay <dir>                             # re-score saved packs, per-case pass counts
```

`--retrieval-only` grades only the source-pack expectations (source counts, distinct hosts, required URLs and local files, evidence patterns). Ask cases make no model call before their pack; the research case still plans with the model, so its retrieval result depends on that plan. Saved packs keep file names and excerpts (never local paths) from your own sources, and a target inside the repository, including through a symlink, is refused. `--repeat` with `--json` prints one document with every run and a retrieval tally. Repeated runs pause 30 s between runs by default (`--pause-ms <ms>` to change, 0 to disable) so a session does not get every working search engine suspended.

## Run the live journey

The journey copies synthetic fixtures from `e2e/fixtures/orchard-journey` into a working folder the server can read, saves and deletes validation items in the running installation, restarts the app container, and temporarily disables public search providers. Run it alone.

```bash
# compose.override.yml also mounts the working folder read-only at /home/keepindex/journey
KEEPINDEX_LIVE_URL=http://localhost:5173 \
KEEPINDEX_JOURNEY_DIR="$HOME/keepindex-journey" \
KEEPINDEX_JOURNEY_SERVER_DIR=/home/keepindex/journey \
KEEPINDEX_LIVE_CONNECTION=<connection id> KEEPINDEX_LIVE_MODEL=<model id> \
  bunx playwright test --project=live --workers=1 --reporter=line
```

Screenshots and the step log go to `test-results/live-journey` (gitignored) unless `KEEPINDEX_LIVE_ARTIFACTS_DIR` points elsewhere. They can contain answers from your own sources; review them before publishing anything. Move the journey's saved validation items to Trash afterwards so they do not join later recall.

## Next work, in order

1. Answer completeness: the seasons answer omits the tilt angle or the sun-angle mechanism, and the research report sometimes omits the no-cloud constraint, while retrieval passes. Investigate with `--retrieval-only` packs held fixed, one prompt change at a time.
2. Fusion harness wording (R4): fusion now passes; any change to its accepted phrasings stays the maintainer's decision.
3. Re-measure the local Lemonade default and the optional model tiers, last measured in September (H4).
4. Split `server/index.ts` one route family at a time (H3).
5. After the v1.3.0 tag, the PanCode hub row for the Agent Plugin, pinned to the tagged `pancode/` tree.
