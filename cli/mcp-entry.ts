// Entry point of the bundled pancode/server.mjs that the Agent Plugin launches
// with Node. It serves the same read-only tools as `keepidx mcp`.
import { KEEPINDEX_VERSION, resolveKeepIndexUrl } from './index'
import { createMcpServer, serveStdio } from './mcp-server'

/** The plugin's documented default; PanCode's trust command allows exactly this host and port. */
export const PLUGIN_DEFAULT_KEEPINDEX_URL = 'http://127.0.0.1:5173'

let appUrl: string
try {
  appUrl = resolveKeepIndexUrl(undefined, { ...process.env, KEEPINDEX_URL: process.env.KEEPINDEX_URL?.trim() || PLUGIN_DEFAULT_KEEPINDEX_URL })
} catch (error) {
  process.stderr.write(`keepindex mcp: ${error instanceof Error ? error.message : 'invalid KEEPINDEX_URL'}\n`)
  process.exit(2)
}
await serveStdio(createMcpServer({ appUrl, version: KEEPINDEX_VERSION }))
