# KeepIndex v1.2 handoff

Updated December 1, 2026. Branch `release/v1.2` in `PanStudio/keepindex`. v1.2.0 has not been tagged or released.

## Read first

1. [Release report](RELEASE-CANDIDATE-REPORT-1.2.md): the December 1 section is current; the September sections are history.
2. [AI connections](LOCAL-INFERENCE.md): local runtimes, LiteLLM gateways, embeddings and the thinking switch.
3. [Website deployment](../website/keepindexing/deploy/README.md): keepindex.ing on GitHub Pages.

## Current state

- Unit 813/0, typecheck clean, browser suite 14/14, full live journey passing (nine steps, five named queries).
- Unchanged correctness corpus: seasons, Bun and HTTP pass reliably on the gateway model; research passes in some runs; fusion answers are substantively right but miss the harness phrasing. See the report for the manual reading.
- Pre-migration database backups are never tracked (`server/backups/` is ignored).

## Run the stack

```bash
cp .env.example .env            # set LLM_URL, LLM_API_KEY, LLM_MODEL, KEEPINDEX_EMBEDDING_MODEL
docker compose up -d --build
curl -fsS http://localhost:5173/api/health
```

Mount knowledge folders read-only in a machine-local `compose.override.yml` (see `compose.override.example.yml`), then add the container path in **Knowledge resources**. Saved connections in the data volume take precedence over `.env`; edit them in **Settings → AI connections**.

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

1. Research case: make vault admission of the directly relevant note reliable and reduce dependence on SearXNG result counts; then rerun the unchanged corpus several times.
2. Fusion case: decide with the maintainer whether the harness should accept equivalent independence and no-disagreement phrasings. Do not change it to make a run green.
3. Re-measure the local Lemonade default and the optional model tiers, which were last measured in September.
4. Release: after the maintainer's go, tag v1.2.0, publish release notes, and let the Pages workflow deploy keepindex.ing once DNS and Pages settings are in place.
