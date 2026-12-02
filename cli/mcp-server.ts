/**
 * A read-only Model Context Protocol server over a running KeepIndex.
 *
 * KeepIndex retrieves; the calling agent composes and cites. Every tool reads
 * through the app's own loopback API, so its host, origin and path checks
 * apply unchanged. Nothing here generates answers, writes, or changes the
 * index. Web search runs only when a tool call asks for it, and results never
 * carry local paths: hits get session-scoped opaque ids.
 */
import { randomUUID } from 'node:crypto'
import { formatVersionReport, serverVersionOf } from './index'

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const

export type JsonRpcId = string | number | null
type JsonRpcRequest = { jsonrpc?: string; id?: JsonRpcId; method?: string; params?: unknown }
type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string } }

const LOCAL_SOURCES = ['files', 'vault', 'documents', 'saved'] as const
const ALL_SOURCES = ['files', 'vault', 'documents', 'history', 'saved', 'web'] as const
type SourceName = (typeof ALL_SOURCES)[number]

const MAX_HITS = 30
const MAX_REMEMBERED_HITS = 2000
const SNIPPET_CHARS = 400
const READ_LINES = 120

type LocalHit = { kind: 'local'; filePath: string; startLine: number; endLine: number }
type SavedHit = { kind: 'saved'; itemId: string; text: string }
type WebHit = { kind: 'web'; url: string }
type RememberedHit = LocalHit | SavedHit | WebHit

const TOOLS = [
  {
    name: 'keepindex_search',
    title: 'Search KeepIndex',
    description: 'Search the user\'s private KeepIndex: indexed folders and Obsidian vaults, documents, saved Collections and, only when asked, imported browser history and the public web. Returns ranked hits with ids; read a hit before making any claim from it.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search text. Supports type:, ext:, path:, tag:, before:, "exact phrase" and -excluded operators.', minLength: 1, maxLength: 1000 },
        sources: {
          type: 'array',
          description: 'Where to search. Default: files, vault, documents, saved. Add "history" for imported browser history and "web" to send the query to public search engines.',
          items: { type: 'string', enum: [...ALL_SOURCES] },
          uniqueItems: true,
        },
        limit: { type: 'integer', minimum: 1, maximum: MAX_HITS, default: 10 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'keepindex_read',
    title: 'Read a KeepIndex hit',
    description: 'Read the excerpt behind a hit id from keepindex_search or keepindex_recall: lines of a local file, or the saved passage. Web hits return their URL; fetch the page with your own tool.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 80 },
        startLine: { type: 'integer', minimum: 1 },
        endLine: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'keepindex_recall',
    title: 'Recall saved knowledge',
    description: 'Search the user\'s saved Collections (answers, passages and links kept on purpose). Saved copies of one source are not independent corroboration.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 1000 },
        limit: { type: 'integer', minimum: 1, maximum: MAX_HITS, default: 8 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'keepindex_status',
    title: 'KeepIndex status',
    description: 'Report whether KeepIndex is healthy, why it is degraded if it is, and which knowledge resources are indexed.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
] as const

type ToolResult = { content: Array<{ type: 'text'; text: string }>; structuredContent?: unknown; isError?: boolean }

function textResult(text: string, structuredContent?: unknown): ToolResult {
  return { content: [{ type: 'text', text }], ...(structuredContent === undefined ? {} : { structuredContent }) }
}

function errorResult(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

function truncate(text: string, limit: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean
}

function boundedInt(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
  return Math.min(maximum, Math.max(minimum, number))
}

export type McpServerOptions = {
  appUrl: string
  fetch?: typeof fetch
  version: string
}

export function createMcpServer(options: McpServerOptions) {
  const fetcher = options.fetch ?? fetch
  const appUrl = options.appUrl.replace(/\/$/, '')
  const hits = new Map<string, RememberedHit>()

  const remember = (hit: RememberedHit): string => {
    if (hits.size >= MAX_REMEMBERED_HITS) hits.delete(hits.keys().next().value!)
    const id = `kix_${randomUUID().replace(/-/g, '').slice(0, 16)}`
    hits.set(id, hit)
    return id
  }

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response
    try {
      response = await fetcher(`${appUrl}${path}`, {
        ...init,
        headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      })
    } catch (error) {
      // Only the loopback origin is shown, never the request path or the underlying error.
      const where = new URL(appUrl).origin
      const why = error instanceof Error && error.name === 'TimeoutError' ? 'did not answer in time' : 'is not running or not reachable'
      throw new Error(`KeepIndex ${why} at ${where}. Start KeepIndex, or set KEEPINDEX_URL if it listens on another port.`)
    }
    const payload = await response.json().catch(() => ({})) as T & { error?: string }
    if (!response.ok) throw new Error(payload.error ? `KeepIndex: ${payload.error}` : `KeepIndex returned HTTP ${response.status}`)
    return payload
  }

  type SearchApiResult = {
    kind?: string; title?: string; url?: string; snippet?: string; score?: number
    filePath?: string; fileName?: string; startLine?: number; endLine?: number; resourceLabel?: string
    savedIn?: string[]; savedItemTitle?: string
  }

  async function search(args: Record<string, unknown>): Promise<ToolResult> {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 1000) : ''
    if (!query) return errorResult('query is required')
    if (args.sources !== undefined && !Array.isArray(args.sources)) return errorResult(`sources must be an array of: ${ALL_SOURCES.join(', ')}`)
    const requested = (args.sources as unknown[] | undefined) ?? []
    const unknown = requested.filter((value) => !(ALL_SOURCES as readonly unknown[]).includes(value))
    if (unknown.length > 0) return errorResult(`Unknown sources: ${unknown.map((value) => JSON.stringify(value)).join(', ')}. Use: ${ALL_SOURCES.join(', ')}.`)
    const sources: SourceName[] = requested.length > 0 ? [...new Set(requested as SourceName[])] : [...LOCAL_SOURCES]
    const limit = boundedInt(args.limit, 10, 1, MAX_HITS)

    const settled = await Promise.allSettled(sources.map(async (target) => {
      const params = new URLSearchParams({ q: query, target, count: String(Math.max(5, limit)) })
      const payload = await api<{ results?: SearchApiResult[] }>(`/api/search?${params}`)
      return (payload.results ?? []).map((result) => ({ ...result, target }))
    }))
    const failures = settled.flatMap((outcome, index) => outcome.status === 'rejected' ? [`${sources[index]}: ${outcome.reason instanceof Error ? outcome.reason.message : 'failed'}`] : [])
    const seen = new Set<string>()
    const merged = settled
      .flatMap((outcome) => outcome.status === 'fulfilled' ? outcome.value : [])
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .filter((result) => {
        const key = result.url || `${result.filePath}:${result.startLine}` || result.title || ''
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .slice(0, limit)

    const rows = merged.map((result) => {
      const kind = result.kind === 'web' || result.kind === 'history' || result.kind === 'saved' ? result.kind : 'local'
      const hit: RememberedHit = result.filePath
        ? { kind: 'local', filePath: result.filePath, startLine: result.startLine ?? 1, endLine: result.endLine ?? result.startLine ?? 1 }
        : kind === 'saved'
          ? { kind: 'saved', itemId: result.savedIn?.[0] ?? '', text: result.snippet ?? '' }
          : { kind: 'web', url: result.url ?? '' }
      const id = remember(hit)
      const location = result.filePath
        ? `${result.resourceLabel ? `${result.resourceLabel} › ` : ''}${result.fileName ?? 'file'}${result.startLine ? ` (lines ${result.startLine}-${result.endLine ?? result.startLine})` : ''}`
        : result.url
          ? `${result.url}${kind === 'history' ? ' (browser history)' : ''}`
          : `saved in "${result.savedItemTitle ?? 'Collections'}"`
      return { id, source: result.target, kind, title: result.title || result.fileName || '', location, snippet: truncate(result.snippet ?? '', SNIPPET_CHARS) }
    })

    const lines = rows.map((row, index) => `${index + 1}. [${row.id}] ${row.title} — ${row.location}\n   ${row.snippet}`)
    const note = failures.length ? `\nUnavailable sources: ${failures.join('; ')}` : ''
    return textResult(rows.length ? `${lines.join('\n')}${note}` : `No hits for "${query}" in ${sources.join(', ')}.${note}`, { hits: rows, sources, unavailable: failures })
  }

  async function read(args: Record<string, unknown>): Promise<ToolResult> {
    const id = typeof args.id === 'string' ? args.id : ''
    const hit = hits.get(id)
    if (!hit) return errorResult('Unknown hit id. Use an id returned by keepindex_search or keepindex_recall in this session.')
    if (hit.kind === 'web') return textResult(`Web hit: ${hit.url}\nKeepIndex does not fetch web pages for you; open it with your own fetch tool.`, { kind: 'web', url: hit.url })
    if (hit.kind === 'saved') {
      if (hit.itemId) {
        const payload = await api<{ item?: { title?: string; body?: { markdown?: string } } }>(`/api/library/items/${encodeURIComponent(hit.itemId)}`).catch(() => null)
        const markdown = payload?.item?.body?.markdown
        if (markdown) return textResult(truncate(markdown, 6000), { kind: 'saved', title: payload?.item?.title ?? '' })
      }
      return textResult(hit.text || 'The saved passage has no retained text.', { kind: 'saved' })
    }
    const startLine = boundedInt(args.startLine, hit.startLine, 1, Number.MAX_SAFE_INTEGER)
    const endLine = boundedInt(args.endLine, Math.max(hit.endLine, startLine), startLine, startLine + READ_LINES - 1)
    const params = new URLSearchParams({ path: hit.filePath, startLine: String(startLine), endLine: String(endLine) })
    const file = await api<{ fileName: string; startLine: number; endLine: number; totalLines: number; content: string }>(`/api/knowledge/file?${params}`)
    const { startLine: first, endLine: last, totalLines: total, fileName } = file
    const body = file.content.split('\n')
    const width = String(last).length
    const numbered = body.map((line, index) => `${String(first + index).padStart(width, ' ')} | ${line}`).join('\n')
    const header = `${fileName} lines ${first}-${last} of ${total} (cite as ${fileName}:<line>)`
    return textResult(`${header}\n\n${numbered}`, { kind: 'local', fileName, startLine: first, endLine: last, totalLines: total })
  }

  async function recall(args: Record<string, unknown>): Promise<ToolResult> {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 1000) : ''
    if (!query) return errorResult('query is required')
    const limit = boundedInt(args.limit, 8, 1, MAX_HITS)
    const payload = await api<{ candidates?: Array<{ itemId: string; itemTitle: string; title: string; text: string; url: string | null; filePath: string | null; startLine: number | null; endLine: number | null; savedIn?: string[] }> }>(
      '/api/library/recall', { method: 'POST', body: JSON.stringify({ query }) },
    )
    const rows = (payload.candidates ?? []).slice(0, limit).map((candidate) => {
      const id = remember(candidate.filePath
        ? { kind: 'local', filePath: candidate.filePath, startLine: candidate.startLine ?? 1, endLine: candidate.endLine ?? candidate.startLine ?? 1 }
        : { kind: 'saved', itemId: candidate.itemId, text: candidate.text })
      return { id, item: candidate.itemTitle, title: candidate.title, url: candidate.url, savedInItems: candidate.savedIn?.length ?? 1, snippet: truncate(candidate.text, SNIPPET_CHARS) }
    })
    const lines = rows.map((row, index) => `${index + 1}. [${row.id}] ${row.title} (saved in "${row.item}"${row.savedInItems > 1 ? ` and ${row.savedInItems - 1} more` : ''})${row.url ? ` — ${row.url}` : ''}\n   ${row.snippet}`)
    return textResult(rows.length ? lines.join('\n') : `Nothing saved matches "${query}".`, { hits: rows })
  }

  async function status(): Promise<ToolResult> {
    const health = await api<{ status?: string; healthScore?: number; degradedReasons?: Array<{ message: string }>; aiConnectionName?: string; aiConnectionScope?: string; activeModel?: string }>('/api/health')
    const serverVersion = serverVersionOf(health)
    const knowledge = await api<{ resources?: Array<{ label: string; mounted: boolean; fileCount: number; chunkCount: number }> }>('/api/knowledge/status').catch(() => ({ resources: [] as never[] }))
    const resources = (knowledge.resources ?? []).map((resource) => ({ label: resource.label, mounted: resource.mounted, files: resource.fileCount, chunks: resource.chunkCount }))
    const [versionLine, warningLine] = formatVersionReport(serverVersion).trimEnd().split('\n')
    const versionWarning = warningLine ?? null
    const summary = {
      status: health.status ?? 'unknown',
      healthScore: health.healthScore ?? null,
      reasons: (health.degradedReasons ?? []).map((reason) => reason.message),
      ai: { connection: health.aiConnectionName ?? null, scope: health.aiConnectionScope ?? null, model: health.activeModel ?? null },
      resources,
      serverVersion,
      versionWarning,
    }
    const text = [
      `KeepIndex is ${summary.status}${summary.healthScore == null ? '' : ` (${summary.healthScore}%)`}.`,
      ...summary.reasons.map((reason) => `- ${reason}`),
      versionLine,
      ...(versionWarning ? [versionWarning] : []),
      `Resources: ${resources.length ? resources.map((resource) => `${resource.label} (${resource.files} files${resource.mounted ? '' : ', not mounted'})`).join(', ') : 'none'}.`,
    ].join('\n')
    return textResult(text, summary)
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      if (name === 'keepindex_search') return await search(args)
      if (name === 'keepindex_read') return await read(args)
      if (name === 'keepindex_recall') return await recall(args)
      if (name === 'keepindex_status') return await status()
      return errorResult(`Unknown tool: ${name}`)
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : 'KeepIndex request failed')
    }
  }

  async function handle(raw: unknown): Promise<JsonRpcResponse | null> {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
    }
    const message = raw as JsonRpcRequest
    const id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null
    const isNotification = message.id === undefined
    const reply = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result })
    const fail = (code: number, text: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message: text } })
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') return isNotification ? null : fail(-32600, 'Invalid request')
    if (isNotification) return null
    const params = (message.params && typeof message.params === 'object' ? message.params : {}) as Record<string, unknown>
    switch (message.method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
        const protocolVersion = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0]
        return reply({
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'keepindex', title: 'KeepIndex', version: options.version },
          instructions: 'Read-only private search over the user\'s KeepIndex. Search first, read a hit before making a claim from it, and cite the file and lines or URL. Web search only runs when you include "web" in sources.',
        })
      }
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({ tools: TOOLS })
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : ''
        const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>
        return reply(await callTool(name, args))
      }
      default:
        return fail(-32601, `Method not found: ${message.method}`)
    }
  }

  return { handle, tools: TOOLS }
}

/** Newline-delimited JSON-RPC over stdio. Diagnostics go to stderr only. */
export async function serveStdio(
  server: ReturnType<typeof createMcpServer>,
  input: AsyncIterable<Uint8Array | string> = process.stdin,
  write: (line: string) => void = (line) => { process.stdout.write(line) },
): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ''
  const inFlight = new Set<Promise<void>>()
  const dispatch = (line: string) => {
    if (!line.trim()) return
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
      return
    }
    const requestId = message && typeof message === 'object' && !Array.isArray(message) && 'id' in message
      ? (message as { id?: unknown }).id
      : null
    const task: Promise<void> = server.handle(message)
      .then((response) => {
        if (response) write(`${JSON.stringify(response)}\n`)
      })
      .catch((error: unknown) => {
        const id = typeof requestId === 'string' || typeof requestId === 'number' ? requestId : null
        write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: error instanceof Error ? error.message : 'Internal error' } })}\n`)
      })
      .finally(() => { inFlight.delete(task) })
    inFlight.add(task)
  }
  for await (const chunk of input) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      dispatch(buffer.slice(0, newline))
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
    }
  }
  dispatch(buffer)
  await Promise.all(inFlight)
}
