<p align="center">
  <img src="assets/brand/keepindex-lockup.svg" width="900" alt="KeepIndex — Search your world. Keep it yours." />
</p>

# KeepIndex

**Private search on your computer. Your choice of AI.**

KeepIndex brings your selected folders, Obsidian vaults, documents, and opt-in browser history together with web search. Its application, index, and search engine container run on the computer you use. AI uses your selected local runtime or remote endpoint. Open the local app, find your sources, and inspect the citations behind an answer.

[keepindex.ing](https://keepindex.ing) is the product website and installation guide. It does not host your search workspace. There is no KeepIndex account, hosted index, cloud AI fallback, device pairing, or cross-device synchronization. Federation is deferred.

## The product loop

KeepIndex operates through a five-stage loop:

1. **Search**: query your local folders, Obsidian vaults, browser history, or public web sources from one search bar.
2. **Inspect evidence**: examine the exact passages, line coordinates, and URLs cited in the generated answer.
3. **Keep what matters**: save the complete answer, a highlighted passage, source cards, or local pointers with explicit component control.
4. **Organize**: assign saved items to flat collections, apply tags, and link related items in the Collections workspace.
5. **Retrieve later**: recall your saved findings during future searches, citing prior knowledge with `[S n]` markers and collection-scoped retrieval.

## Collections

Collections provide a structured, local repository for retaining answers, research reports, source cards, and manual notes. When saving an answer, an explicit policy defines what components to store: full prose or selections, citation graphs, supporting excerpts, source URLs, or local file pointers without copying document text. Stored items belong to one or more flat collections, carry user notes and tags, and track evidence provenance. During future queries, the recall engine searches this saved knowledge, cites past findings with `[S n]` markers, and incorporates verified context into new answers.

## Model tiers and continuing a question

In Settings, optionally assign local models to Quick, Balanced, and Deep. Auto intelligence routes focused questions to Quick, explanations and comparisons to Balanced, and research or complex synthesis to a thinking-capable Deep model. You can also choose a tier explicitly or keep **Selected model** for the existing default. All tiers use the active local connection; configuration does not change the default model. See [upgrade and model setup](docs/UPGRADE.md#optional-local-model-tiers) and the [current validation results](docs/RELEASE-CANDIDATE-REPORT-1.2.md) before choosing models.

Use the follow-up field below an accepted answer to continue its topic. Earlier answers remain expandable with their original citation links. Follow-ups, related questions, and refinements such as Simplify and Go Deeper send the conversation context to the backend and retrieve fresh evidence for the new question. Up to eight accepted earlier turns are included; reloading the page starts a new conversation.

## From install to your first reusable saved answer

Follow this walkthrough to configure KeepIndex, index a note, generate an answer, and save it for future recall:

1. **Start the stack**: clone the repository, copy `.env.example` to `.env`, and start the containers:
   ```bash
   git clone https://github.com/panmorphic/keepindex.git
   cd keepindex
   cp .env.example .env
   docker compose up -d --build
   ```
2. **Connect an AI runtime**: open [http://localhost:5173](http://localhost:5173), navigate to **Settings → AI connections**, and select a running local engine such as Lemonade, LM Studio, or Ollama.
3. **Add a source folder**: create `compose.override.yml` to bind-mount a folder (such as your Obsidian vault) to `/home/keepindex/knowledge:ro`, run `docker compose up -d`, then register that container path under **Knowledge resources** in the UI.
4. **Run a search**: ask a question relevant to your notes using the **Vault** or **All** target, and inspect the retrieved excerpts and line coordinates cited in the answer.
5. **Save the answer**: click **Save** (or press `Ctrl+S`), choose a preset such as **Complete response** or **Selected passage**, assign a collection name, and confirm the save.
6. **Find it again via recall**: in a later query, type a related question with the **Include saved** scope active; the engine recalls your saved item, surfaces its provenance, and cites it as `[S1]`.

## Start on your computer

Install Docker Desktop or Docker Engine with Compose. For AI answers, connect a local model runtime or explicitly select a remote AI endpoint; Docker does not automatically download a model. See [local inference](docs/LOCAL-INFERENCE.md) for local runtimes and remote gateways.

```bash
git clone https://github.com/panmorphic/keepindex.git
cd keepindex
cp .env.example .env
# Set LLM_URL to your preferred AI endpoint; choose a model that fits your RAM.
./start.sh
```

Open **[http://localhost:5173](http://localhost:5173)** on this computer. The launcher builds the app, starts its SearXNG container, and creates a persistent SQLite volume. Ctrl+C stops the foreground stack. To run in the background:

```bash
docker compose up -d --build
docker compose ps
```

Both published ports are fixed to loopback: KeepIndex `5173`, SearXNG `8888`. Changing `KEEPINDEX_BIND_ADDRESS` no longer exposes the app. The API also rejects remote Host names and foreign browser origins. Native development binds to `127.0.0.1`.

Search can run without an AI model. Answer and research modes report unavailable inference if the local runtime is stopped. Nothing is rerouted to another machine.

## Select your AI

Open **Settings → AI connections**. Choose Lemonade, LM Studio, Ollama, llama.cpp,
a remote OpenAI-compatible gateway (for example LiteLLM), or add another compatible
endpoint. **Check endpoints** probes the configured public model APIs. Then choose
a model from that endpoint's catalog.

Local AI is recommended by default. Selecting remote AI sends prompts and retrieved
excerpts to that endpoint; the original files and local index remain on this computer.
The selected endpoint and its scope are shown beside the query box. There is no
automatic fallback between connections. See [AI connections](docs/LOCAL-INFERENCE.md)
for URLs, credentials, persistence, and Docker networking.

## Search providers

KeepIndex manages public retrieval through an extensible provider registry:

* **SearXNG (Local)**: the default self-hosted provider. Runs in a local container on port 8888 without API keys or accounts.
* **Brave Search**: an optional direct adapter for web and news search. Requires a user-supplied API key; marked unverified live in this release because tests ran against conformance suites and synthetic fixtures rather than a live paid subscription.
* **GitHub Releases**: a keyless lookup of a repository's latest published release through the GitHub API. Operates anonymously up to 60 requests per hour or with a personal access token for higher limits.

See [docs/providers.md](docs/providers.md) for capability definitions, budget enforcement, and registry mechanics.

## Give it a folder

A container cannot read your laptop's folders until you grant access. Create `compose.override.yml` with a selected folder mounted read-only:

```yaml
services:
  keepindex:
    volumes:
      - type: bind
        source: /absolute/path/to/your/notes
        target: /home/keepindex/knowledge
        read_only: true
```

Restart with `docker compose up -d`, open **Knowledge resources**, and add `/home/keepindex/knowledge`. That is the container path, not the original host path. Add more explicit mounts for other folders. Do not mount your entire home directory just to reach one vault.

On Windows with WSL, the source might be `/mnt/c/Users/you/Documents/notes`. On macOS it might be `/Users/you/Documents/notes`; grant Docker Desktop file sharing for that folder if prompted. A native Linux/WSL install can use accessible paths under `/home` and `/mnt` directly.

KeepIndex reads text and code, PDF through Poppler, and DOCX/ODT/RTF/EPUB through Pandoc. The production image includes these extractors. Unsupported files may have metadata-only entries. Obsidian aliases, tags, and wiki links become searchable metadata. Re-index after changing files. All connected resources share a default index budget of 40,000 files and 250,000 chunks; adding a new resource is refused when that shared budget is full.

Secret-like files, hidden folders, credentials, and key material are excluded by default. These exclusions are a useful filter, not a guarantee that arbitrary documents contain no secrets. Select your folders accordingly. Removing an index does not delete original files.

## Choose browser profiles explicitly

A website cannot read browser history just because you open it. KeepIndex imports readable history databases on this computer only after you choose profiles and press **Import selected profiles** in Knowledge resources. It imports URL, title, visit count, and timestamp metadata; it does not import passwords or cookies.

For Docker, mount a selected profile directory read-only and configure the history file path. Mounting the directory also makes SQLite sidecar files available when present:

```yaml
services:
  keepindex:
    environment:
      KEEPINDEX_BROWSER_HISTORY_PATHS: /home/keepindex/browser/chrome/History
    volumes:
      - type: bind
        source: /absolute/path/to/your/Chrome/User Data/Default
        target: /home/keepindex/browser/chrome
        read_only: true
```

Firefox uses `places.sqlite`. Separate multiple configured paths with semicolons. Close the browser and retry if its live database cannot be copied consistently. Review discovered profiles in the UI; none are selected automatically. A mounted profile directory may contain other sensitive browser files even though the importer reads only history, so grant only the profiles you intend to use. Browser history from your phone is not available to this installation.

## Search locally, or include the web

| Source | What happens | Where the data goes |
| --- | --- | --- |
| Selected files and vaults | Extract, chunk, index, and rank locally | This computer's SQLite index and local application |
| Selected browser history | Import and search URL/title/visit metadata | This computer's SQLite index |
| Saved Collections | Recall saved answers, notes, and excerpts | This computer's SQLite database |
| AI answers and embeddings | Use your selected endpoint | Local runtime by default; remote endpoints receive prompts and retrieved excerpts when selected |
| Web search | Configured providers query public engines | Search terms reach external engines; opened/fetched websites see normal requests |
| Exports | You choose to download a backup | The location you choose; the export contains private data |

Choose **Files**, **Vaults**, **Docs**, **History**, or **Saved** to retrieve that local source category without web discovery. **All** and **Web** send search terms to public search engines. Do not put private details into a query that includes the web. Running SearXNG locally does not make external web searches offline or invisible to search engines.

Useful operators: `type:note`, `ext:pdf`, `path:projects`, `tag:research`, `before:2026-01-01`, `"exact phrase"`, and `-excluded`.

Search combines ranked results from available sources. Answer and research modes send a bounded evidence pack to the selected AI endpoint. Citation checks validate identifiers, coverage, and lexical support during repair; they cannot prove every generated claim true. Inspect the cited sources for important decisions.

## Privacy boundary

All local files, Obsidian vaults, SQLite databases, Collections, and search history remain on your computer. Outbound network activity occurs only when public web queries reach configured search providers, or when AI prompts reach your explicitly selected inference endpoint. Local file contents, saved collections, research trail expansions over private context, and operational diagnostics are never transmitted to public search engines or external tracking services.

See [docs/privacy.md](docs/privacy.md) for data classification, retention windows, and deletion semantics.

## One installation, one device

```text
YOUR COMPUTER
  Browser / installed PWA
             │ loopback
  KeepIndex UI + API ─── SQLite index, settings, evidence records
        │                         │
        │                 selected local folders / history / Collections
        ├── local AI connection (local runtime or selected remote endpoint)
        └── search providers (local SearXNG container or optional external APIs)
```

A phone opening `keepindex.ing` sees the product site. It does not connect to this computer. An independent installation on another computer has its own sources and index. Remote access, NAS discovery, pairing, and federation are outside this release's supported deployment model. An OS-mounted network share is technically readable like a folder, but indexing it copies extracted content into this computer's index; it does not provide source-resident federation.

The local API has no user authentication. Loopback and browser-origin checks are the boundary for a personal installation, not isolation from other OS users or malicious software already on the computer. Keep the OS account protected. SQLite and browser storage are not encrypted by KeepIndex; use full-disk encryption and protected backups when needed. Do not publish the app behind a tunnel or reverse proxy.

## Operate and develop

```bash
docker compose logs --tail=80 keepindex
docker compose stop                 # retain containers and data
docker compose down                 # remove containers; retain named volumes
# docker compose down -v deletes the local index and app state; original files remain.
```

To develop KeepIndex, use a separate clone from the one you run every day. Install Bun, Docker, and optional document extractors, then mark the clone as a development checkout before you start any containers:

```bash
bun install --frozen-lockfile
bun run dev:setup
```

`dev:setup` updates `.env` so that Docker Compose in this clone uses its own `keepindex-dev` project, image, and volumes, on ports `5273` and `8988`. Your installed KeepIndex keeps its data and ports `5173` and `8888`. Without this step, `docker compose up` in any clone replaces the containers of your installed KeepIndex, because every clone shares the project name `keepindex`. The command refuses to run in the folder your installed KeepIndex was started from.

```bash
# Native development at http://localhost:5273
docker compose up -d searxng
bun run dev

# Or the full container stack on the same port
docker compose up -d --build

# Remove the development stack and its data
docker compose -p keepindex-dev down -v
```

`.env.local` overrides `.env` in Bun. For native development, set `LLM_URL` there to a native address such as `http://127.0.0.1:8080`.

The native CLI supports `bun run keepidx doctor`, `status`, `status --json`, `open`, and `start --detach`. It checks the environment in which it runs; a host CLI cannot inspect Docker's internal database mount or resolve every Docker-only hostname. For the exact running stack, inspect `docker compose ps` and `curl -fsS http://localhost:5173/api/health`.

### Use KeepIndex from an agent

`bun run keepidx mcp` serves KeepIndex to an agent as a Model Context Protocol server over stdio. Its four tools are read-only: `keepindex_search` (files, vaults, documents and saved items by default; browser history and the public web only when a call asks for them), `keepindex_read` (the excerpt behind a hit), `keepindex_recall` (saved Collections) and `keepindex_status`. The agent composes and cites; KeepIndex retrieves through the running app's loopback API, never generates answers, writes, or changes the index, and returns opaque hit ids instead of local file paths. Start KeepIndex first, then register the command with your agent, for example `{"command": "bun", "args": ["run", "--silent", "--cwd", "/path/to/keepindex", "keepidx", "mcp"]}`. The [`pancode/`](pancode/README.md) directory is the KeepIndex Agent Plugin: the same server bundled for Node, its MCP declarations and a grounded-search Agent Skill, usable from PanCode, Claude Code and Codex.

### Tested platforms

WSL2 Docker on a Windows/WSL2 workstation (24 CPU cores, 31 GiB RAM, Bun 1.4.00) was the only environment exercised in the v1.2 benchmark evaluation suite. Other platforms have not been verified in this release.

The [v1.2 benchmark report](docs/benchmarks/2026-09-11-v1.2/README.md) details memory reduction, FTS5 query latency, and indexing performance. The earlier [local model comparison](docs/benchmarks/2026-09-11/README.md) records Hugging Face weights, Lemonade configurations, and model latency measurements.

```bash
bun run test
bun run typecheck
bun run build
```

All public application API routes live under the same local origin. Example:

```bash
curl -N http://localhost:5173/api/ask \
  -H 'Content-Type: application/json' \
  -d '{"query":"What do my notes say about indexing?","target":"vault"}'
```

Settings contains local state export, restore, and reset controls. Exports can contain private content. Original source files are never removed by a KeepIndex reset. The separate [website deployment guide](website/keepindexing/deploy/README.md) covers static product hosting only.

## Documentation index

* [Collections User Guide](docs/COLLECTIONS.md): saving presets, component policies, workspace views, tags, evidence ledger, and recall.
* [Architecture and System Design](docs/ARCHITECTURE.md): data flow, local FTS5 indexing, library storage model, and decision records.
* [Upgrade and Recovery Guide](docs/UPGRADE.md): schema migrations, pre-migration backups, rollback, and verification steps.
* [Release Notes v1.4.1](docs/RELEASE-NOTES-1.4.1.md): local search finds short technical terms and plain questions.
* [Release Notes v1.4.0](docs/RELEASE-NOTES-1.4.0.md): numbered agent reads, editor-accurate line ranges, no hang on an unreachable search or AI host, and doctor fixes.
* [Release Notes v1.3](docs/RELEASE-NOTES-1.3.md): agent access over MCP, same-origin evidence, search-engine health, and known limitations.
* [Release Notes v1.2](docs/RELEASE-NOTES-1.2.md): summary of changes, benchmark measurements, and known limitations.
* [Search Providers Guide](docs/providers.md): provider contract, capabilities, budgets, SearXNG, Brave, and GitHub adapters.
* [Privacy and Retention Policy](docs/privacy.md): egress boundaries, record classes, and automatic retention scheduling.
* [Local Inference Guide](docs/LOCAL-INFERENCE.md): configuring local runtimes and remote gateways.
* [Portability and Boundary Brief](docs/PORTABILITY-BRIEF.md): single-computer architecture and deployment invariants.
* [Roadmap](docs/ROADMAP.md): delivered hardening items and future engineering milestones.

## Citing

To cite KeepIndex in your work, use GitHub's **Cite this repository** button on [the repository page](https://github.com/panmorphic/keepindex). It gives APA and BibTeX entries from the repository's `CITATION.cff`.

## License

Copyright 2026 Anthony Kougkas. Licensed under Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Part of Panmorphic. Questions: contact@pancode.dev
