---
name: keepindex-grounded-search
description: "Answers questions about the user's own notes, Obsidian vaults, documents and saved Collections by searching their local KeepIndex through the keepindex MCP server, reading each hit before using it, and citing file and lines or URL. Not for general web research unless the user asks to include the web."
triggers:
  - search my notes
  - what does my vault say about
  - find it in my documents
  - what did I save about
  - check my keepindex
---

# Grounded search in KeepIndex

KeepIndex is the user's private search engine on their own computer. It has
already indexed the folders and vaults they chose, imported browser history
only if they opted in, and keeps the answers and passages they saved. The
`keepindex` server this plugin ships exposes four read-only tools. KeepIndex
retrieves; you read, decide and cite. It never writes, never changes the index
and never generates answers for you.

Call a tool by its capability name, such as `mcp_keepindex__keepindex_search`;
when it is not attached to the session, call it through
`gateway(op="call", capability="mcp_keepindex__keepindex_search", args={...})`.

## Steps

1. **Search locally first.** Call `keepindex_search` with the user's own words.
   The default sources are files, vault, documents and saved items. Narrow with
   operators when useful: `type:note`, `ext:pdf`, `path:projects`,
   `tag:research`, `before:2026-01-01`, `"exact phrase"`, `-excluded`.
2. **Add other sources only when they are wanted.** Include `"history"` only
   when the user asks about pages they visited. Include `"web"` only when the
   user asks for public sources or the local hits cannot answer; a web search
   sends the query to public search engines, so never put private details from
   local hits into it.
3. **Read before you claim.** For every hit you will rely on, call
   `keepindex_read` with its id. A snippet is a locator, not evidence. A web
   hit returns its URL; fetch the page with your own tool if you need it.
4. **Use saved knowledge deliberately.** `keepindex_recall` searches the
   user's Collections. A saved copy of a page or passage is the same source,
   not independent corroboration; say so when you compare them.
5. **Answer with citations.** Cite each claim to the file name and lines, or
   the URL, that you read. State what the sources do not settle as unknown.
   Never present a guess as something the user's notes say.

## When KeepIndex is unavailable

Call `keepindex_status` when results look empty or wrong; it reports whether
KeepIndex is healthy and why it is degraded. If the tools fail or are missing,
tell the user that KeepIndex is not reachable: it must be running on this
computer (`docker compose up -d` in its checkout, then
`http://localhost:5173`), and in PanCode the server must be trusted with
`pancode mcp trust keepindex --allow 127.0.0.1:5173`. For KeepIndex on
another port, `KEEPINDEX_URL` (for example `http://127.0.0.1:5273`) must be
set in the agent's environment and that port allowed; otherwise the server
talks to 5173. Do not fall back to
guessing what their notes contain.
