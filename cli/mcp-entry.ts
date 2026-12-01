// Entry point of the bundled pancode/server.mjs that the Agent Plugin launches
// with Node. It serves the same read-only tools as `keepidx mcp`.
import { KEEPINDEX_VERSION, resolveKeepIndexUrl } from './index'
import { createMcpServer, serveStdio } from './mcp-server'

let appUrl: string
try {
  appUrl = resolveKeepIndexUrl(undefined, process.env)
} catch (error) {
  process.stderr.write(`keepindex mcp: ${error instanceof Error ? error.message : 'invalid KEEPINDEX_URL'}\n`)
  process.exit(2)
}
await serveStdio(createMcpServer({ appUrl, version: KEEPINDEX_VERSION }))
