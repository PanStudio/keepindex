# KeepIndex Agent Plugin

Read-only access to your own KeepIndex from an agent. KeepIndex retrieves from
the folders, Obsidian vaults, documents and saved Collections you indexed on
this computer; the agent reads each hit and cites it. Browser history and the
public web are searched only when a tool call asks for them.

Contents: `plugin.json` (Agent Plugins 1.0.0), `mcp.json` and `.mcp.json`
declaring the bundled `server.mjs` MCP server, and one Agent Skill,
`keepindex-grounded-search`.

## Tools

| Tool | Does |
| --- | --- |
| `keepindex_search` | Ranked hits from files, vault, documents and saved items; `history` and `web` only when listed in `sources` |
| `keepindex_read` | The lines behind a local hit, a saved passage, or a web hit's URL |
| `keepindex_recall` | Matches in saved Collections |
| `keepindex_status` | Health, reasons when degraded, indexed resources |

`keepindex_status` also reports the server version from `/api/health` and warns when it differs from this CLI.

All four are read-only. Hits carry session-scoped opaque ids, never local file
paths. The server only talks to KeepIndex on loopback (`KEEPINDEX_URL`,
default `http://127.0.0.1:5173`) and refuses any other address.

## Requirements

KeepIndex running on the same computer (see the
[KeepIndex README](https://github.com/panmorphic/keepindex#readme)) and Node 20
or newer.

## Use it

PanCode: install the plugin, then trust its server with loopback access to
KeepIndex. From a KeepIndex checkout, install this folder for the project:

```sh
pancode hub install ./pancode --project
pancode mcp trust keepindex --allow 127.0.0.1:5173
```

KeepIndex on another port: the server reads `KEEPINDEX_URL` from PanCode's
own environment (it is listed in `envVars`), and without it targets
`http://127.0.0.1:5173`. Export it before starting PanCode and allow that
port instead:

```sh
export KEEPINDEX_URL=http://127.0.0.1:5273
pancode mcp trust keepindex --allow 127.0.0.1:5273
```

Check with `keepindex_status` that the resources listed are the instance you
meant.

Claude Code and Codex install the plugin from the repository:

```sh
claude plugin marketplace add panmorphic/keepindex && claude plugin install keepindex@keepindex
codex plugin marketplace add panmorphic/keepindex && codex plugin add keepindex@keepindex
```

## Develop

`server.mjs` is generated from `cli/mcp-server.ts` and `cli/mcp-entry.ts`:

```sh
bun run plugin:build
```

A test fails when those sources change without a rebuild.
