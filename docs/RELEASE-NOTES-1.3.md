# KeepIndex v1.3 Release Notes

KeepIndex v1.3 makes answers easier to trust and KeepIndex usable from your coding agent: saved clippings are recognized as copies of the pages they came from, thin research packs are broadened, health explains itself, and a read-only MCP server and Agent Plugin let PanCode, Claude Code, and Codex search your own sources.

## Use KeepIndex from your agent

* **`keepidx mcp`**: a Model Context Protocol server over stdio with four read-only tools: `keepindex_search`, `keepindex_read`, `keepindex_recall`, and `keepindex_status`. It calls the running local app, never generates answers, writes, or changes the index, and returns opaque hit ids instead of local file paths. Files, vaults, documents, and saved items are searched by default; browser history and the public web only when a call asks for them.
* **KeepIndex Agent Plugin** (`pancode/`): the same server bundled for Node, its MCP declarations for PanCode and Claude Code, and a `keepindex-grounded-search` Agent Skill. In PanCode, trust the server with `pancode mcp trust keepindex --allow 127.0.0.1:5173`.

## Answers you can check

* **Saved copies are labelled**: when a vault clipping's frontmatter names the page it was clipped from, and that page is also in the web results, the answer and the Sources panel mark the clipping as a saved copy of that page, including when the page has since moved within its site. The answer is told never to treat the pair as independent corroboration.
* **Quoting a source's own address is allowed**: citation checks accept a cited source's URL and file name, which the answer can see.
* **Research reaches more of the web when engines are blocked**: when a research report would rest on fewer than five web sources, KeepIndex runs one more search with the question's own keywords on general, science, and IT search. Nothing derived from private evidence is sent.

## Search engines and health

* **Blocked engines cool down**: SearXNG now rests an engine for 5 to 15 minutes after a CAPTCHA, denial, or rate limit, instead of retrying it on every query. KeepIndex spaces its own searches 750 ms apart (`KEEPINDEX_SEARCH_MIN_INTERVAL_MS`).
* **Health explains itself**: a degraded status lists its reasons in Settings and in the header tooltip: an unreachable AI connection or SearXNG, a database problem, unmounted knowledge resources by name, or too few answering search engines with their reasons. Health also lists engines disabled in SearXNG and keeps a per-engine record of failures and cooldowns.
* **Faster first answers through LiteLLM**: KeepIndex recognizes a LiteLLM gateway during model discovery, so thinking is turned off from the very first answer.

## For developers

* **Continuous integration**: typecheck, unit tests, the mocked browser suite, and the website build run on every push and pull request, with SHA-pinned actions.
* **Correctness corpus modes**: `--retrieval-only` grades source packs without generating answers, `--save-packs` and `--replay` re-score saved packs (local paths are never saved, and a target inside the repository is refused), `--repeat` tallies runs, and repeated runs pause 30 seconds apart by default.
* **`keepidx version`** reports the release version.

## Known limitations

* **Correctness corpus**: on a remote LiteLLM gateway model (`dynamo/gemma-4-26b-a4b-it`, December 1, 2026), the unchanged corpus passed 3, 4, and 3 of 5 cases in three runs (10 of 15). Retrieval checks passed in all 15 runs. The comparison, release, and HTTP cases passed every run. The research report passed once; it sometimes omits that the vault must make no cloud calls. The seasons answer did not pass; it omits the axial tilt angle or the sun-angle mechanism. Corpus questions and the 80% citation threshold are unchanged. Local runtimes were last measured in September.
* **Search engines**: Google and Wikipedia were blocking this connection during validation; answers relied on the remaining engines.
* **Brave Search** passes conformance tests but has not been verified against the live API.
* **Platforms**: validated with Docker Desktop on Windows with WSL2.

## Upgrade

```bash
git pull
docker compose up -d --build
docker compose restart searxng   # applies the new engine cooldowns
```

There is no database migration in v1.3.
