import { describe, expect, it } from 'bun:test'
import { createMcpServer, serveStdio } from '../cli/mcp-server'
import { KEEPINDEX_VERSION } from '../shared/version'

type Call = { path: string; method: string; body: string | null }

function fakeApp() {
  const calls: Call[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    calls.push({ path: `${url.pathname}${url.search}`, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : null })
    if (url.pathname === '/api/search') {
      const target = url.searchParams.get('target')
      if (target === 'web') return Response.json({ results: [{ kind: 'web', title: 'Public page', url: 'https://example.com/page', snippet: 'public', score: 0.5 }] })
      if (target === 'files') return Response.json({ results: [{ kind: 'file', title: 'plan.md', url: '', snippet: 'Private plan text', score: 0.9, filePath: '/home/user/vault/private/plan.md', fileName: 'plan.md', startLine: 3, endLine: 8, resourceLabel: 'vault' }] })
      return Response.json({ results: [] })
    }
    if (url.pathname === '/api/knowledge/file') return Response.json({ fileName: 'plan.md', startLine: 3, endLine: 8, totalLines: 20, content: 'line three\nline four' })
    if (url.pathname === '/api/library/recall') return Response.json({ candidates: [{ itemId: 'item-1', itemTitle: 'Kept answer', title: 'Passage', text: 'Saved passage text', url: null, filePath: null, startLine: null, endLine: null, savedIn: ['item-1'] }] })
    if (url.pathname === '/api/library/items/item-1') return Response.json({ item: { title: 'Kept answer', body: { markdown: 'Full saved markdown' } } })
    if (url.pathname === '/api/health') return Response.json({ status: 'degraded', healthScore: 82, degradedReasons: [{ code: 'search-engines-degraded', message: 'Only 40% of engines answered.' }], aiConnectionName: 'Gateway', aiConnectionScope: 'remote', activeModel: 'provider/model' })
    if (url.pathname === '/api/knowledge/status') return Response.json({ resources: [{ label: 'vault', mounted: true, fileCount: 12, chunkCount: 40, path: '/home/user/vault' }] })
    return Response.json({ error: 'not found' }, { status: 404 })
  }) as typeof fetch
  return { calls, server: createMcpServer({ appUrl: 'http://127.0.0.1:5173', fetch: fetchImpl, version: '1.2.0' }) }
}

const call = (server: ReturnType<typeof createMcpServer>, name: string, args: Record<string, unknown> = {}) =>
  server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as Promise<{ result: { content: Array<{ text: string }>; structuredContent?: any; isError?: boolean } }>

describe('KeepIndex MCP server', () => {
  it('negotiates a supported protocol version and lists only read-only tools', async () => {
    const { server } = fakeApp()
    const init = await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) as { result: { protocolVersion: string; serverInfo: { name: string } } }
    expect(init.result.protocolVersion).toBe('2025-03-26')
    expect(init.result.serverInfo.name).toBe('keepindex')
    const fallback = await server.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }) as { result: { protocolVersion: string } }
    expect(fallback.result.protocolVersion).toBe('2025-06-18')
    const list = await server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' }) as { result: { tools: Array<{ name: string; annotations: { readOnlyHint: boolean } }> } }
    expect(list.result.tools.map((tool) => tool.name)).toEqual(['keepindex_search', 'keepindex_read', 'keepindex_recall', 'keepindex_status'])
    expect(list.result.tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true)
  })

  it('searches local sources by default and the web only when asked', async () => {
    const { server, calls } = fakeApp()
    await call(server, 'keepindex_search', { query: 'plan' })
    const targets = calls.map((entry) => new URLSearchParams(entry.path.split('?')[1]).get('target'))
    expect(targets.sort()).toEqual(['documents', 'files', 'saved', 'vault'])
    calls.length = 0
    await call(server, 'keepindex_search', { query: 'plan', sources: ['web'] })
    expect(calls.map((entry) => new URLSearchParams(entry.path.split('?')[1]).get('target'))).toEqual(['web'])
  })

  it('never returns local paths and reads a hit through its opaque id', async () => {
    const { server, calls } = fakeApp()
    const found = await call(server, 'keepindex_search', { query: 'plan' })
    const serialized = JSON.stringify(found.result)
    expect(serialized).not.toContain('/home/user')
    expect(found.result.content[0]!.text).toContain('vault › plan.md (lines 3-8)')
    const id = found.result.structuredContent.hits[0].id as string
    expect(id).toMatch(/^kix_[0-9a-f]{16}$/)
    const excerpt = await call(server, 'keepindex_read', { id })
    expect(excerpt.result.content[0]!.text).toContain('plan.md lines 3-8 of 20')
    expect(JSON.stringify(excerpt.result)).not.toContain('/home/user')
    expect(calls.at(-1)!.path).toContain('/api/knowledge/file?path=%2Fhome%2Fuser%2Fvault%2Fprivate%2Fplan.md')
    expect((await call(server, 'keepindex_read', { id: 'kix_unknown' })).result.isError).toBe(true)
  })

  it('keeps a range that really ends on an empty line', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.pathname === '/api/search') {
        return Response.json({ results: url.searchParams.get('target') === 'files' ? [{ kind: 'file', title: 'gap.md', url: '', snippet: 'Title', score: 1, filePath: '/x/gap.md', fileName: 'gap.md', startLine: 1, endLine: 2 }] : [] })
      }
      if (url.pathname === '/api/knowledge/file') return Response.json({ fileName: 'gap.md', startLine: 1, endLine: 2, totalLines: 2, content: 'Title\n' })
      return Response.json({}, { status: 404 })
    }) as typeof fetch
    const server = createMcpServer({ appUrl: 'http://127.0.0.1:5273', fetch: fetchImpl, version: 'test' })
    const found = await call(server, 'keepindex_search', { query: 'title' })
    const text = (await call(server, 'keepindex_read', { id: found.result.structuredContent.hits[0].id })).result.content[0]!.text
    expect(text).toContain('gap.md lines 1-2 of 2')
    expect(text).toContain('2 | ')
  })

  it('numbers read lines for citation', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.pathname === '/api/search') {
        return Response.json({ results: url.searchParams.get('target') === 'files' ? [{ kind: 'file', title: 'rota.txt', url: '', snippet: 'Week 50', score: 1, filePath: '/x/rota.txt', fileName: 'rota.txt', startLine: 1, endLine: 3 }] : [] })
      }
      if (url.pathname === '/api/knowledge/file') return Response.json({ fileName: 'rota.txt', startLine: 1, endLine: 3, totalLines: 3, content: 'Rota\n\nWeek 50: Tomas' })
      return Response.json({}, { status: 404 })
    }) as typeof fetch
    const server = createMcpServer({ appUrl: 'http://127.0.0.1:5273', fetch: fetchImpl, version: 'test' })
    const found = await call(server, 'keepindex_search', { query: 'week 50' })
    const read = await call(server, 'keepindex_read', { id: found.result.structuredContent.hits[0].id })
    const text = read.result.content[0]!.text
    expect(text).toContain('rota.txt lines 1-3 of 3')
    expect(text).toContain('3 | Week 50: Tomas')
    expect(text).not.toContain('4 |')
    expect(read.result.structuredContent).toMatchObject({ startLine: 1, endLine: 3, totalLines: 3 })
  })

  it('reports a missing knowledge file as an error without leaking the local path', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.pathname === '/api/search') {
        return Response.json({ results: url.searchParams.get('target') === 'files' ? [{ kind: 'file', title: 'gone.md', url: '', snippet: 'x', score: 1, filePath: '/home/user/vault/gone.md', fileName: 'gone.md', startLine: 1, endLine: 2 }] : [] })
      }
      if (url.pathname === '/api/knowledge/file') return Response.json({ error: 'file not found' }, { status: 404 })
      return Response.json({}, { status: 404 })
    }) as typeof fetch
    const server = createMcpServer({ appUrl: 'http://127.0.0.1:5273', fetch: fetchImpl, version: 'test' })
    const found = await call(server, 'keepindex_search', { query: 'gone' })
    const read = await call(server, 'keepindex_read', { id: found.result.structuredContent.hits[0].id })
    expect(read.result.isError).toBe(true)
    expect(read.result.content[0]!.text).toContain('KeepIndex: file not found')
    expect(JSON.stringify(read.result)).not.toContain('/home/user')
  })

  it('returns a web hit as a URL without fetching it, and reads saved passages', async () => {
    const { server, calls } = fakeApp()
    const web = await call(server, 'keepindex_search', { query: 'page', sources: ['web'] })
    const before = calls.length
    const read = await call(server, 'keepindex_read', { id: web.result.structuredContent.hits[0].id })
    expect(read.result.content[0]!.text).toContain('https://example.com/page')
    expect(calls.length).toBe(before)
    const saved = await call(server, 'keepindex_recall', { query: 'answer' })
    expect(saved.result.content[0]!.text).toContain('Passage (saved in "Kept answer")')
    expect((await call(server, 'keepindex_read', { id: saved.result.structuredContent.hits[0].id })).result.content[0]!.text).toBe('Full saved markdown')
  })

  it('reports status with reasons and resource labels but no paths', async () => {
    const { server } = fakeApp()
    const status = await call(server, 'keepindex_status')
    expect(status.result.content[0]!.text).toContain('KeepIndex is degraded (82%).')
    expect(status.result.content[0]!.text).toContain('Only 40% of engines answered.')
    expect(JSON.stringify(status.result)).not.toContain('/home/user')
  })

  it('ignores notifications and rejects unknown methods', async () => {
    const { server } = fakeApp()
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    expect(await server.handle({ jsonrpc: '2.0', id: 9, method: 'resources/list' })).toEqual({ jsonrpc: '2.0', id: 9, error: { code: -32601, message: 'Method not found: resources/list' } })
  })

  it('speaks newline-delimited JSON-RPC over stdio', async () => {
    const { server } = fakeApp()
    const output: string[] = []
    async function* input() {
      yield '{"jsonrpc":"2.0","id":1,"method":"ping"}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\nnot json\n'
      yield '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
    }
    await serveStdio(server, input(), (line) => output.push(line))
    const messages = output.map((line) => JSON.parse(line))
    expect(messages.find((message) => message.id === 1)).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
    expect(messages.some((message) => message.error?.code === -32700)).toBe(true)
    expect(messages.find((message) => message.id === 2)?.result.tools).toHaveLength(4)
    expect(output.every((line) => line.endsWith('\n'))).toBe(true)
  })
})

describe('KeepIndex MCP server robustness', () => {
  it('answers non-object JSON lines with Invalid request and keeps serving', async () => {
    const { server } = fakeApp()
    const output: string[] = []
    async function* input() {
      yield 'null\n[]\n42\n"text"\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n'
    }
    await serveStdio(server, input(), (line) => output.push(line))
    const messages = output.map((line) => JSON.parse(line))
    expect(messages.filter((message) => message.error?.code === -32600)).toHaveLength(4)
    expect(messages.find((message) => message.id === 7)).toEqual({ jsonrpc: '2.0', id: 7, result: {} })
  })

  it('turns a failing handler into an internal error for that request id', async () => {
    const output: string[] = []
    const failing = { handle: async () => { throw new Error('boom') }, tools: [] } as unknown as Parameters<typeof serveStdio>[0]
    async function* input() {
      yield '{"jsonrpc":"2.0","id":3,"method":"ping"}\n'
    }
    await serveStdio(failing, input(), (line) => output.push(line))
    expect(JSON.parse(output[0]!)).toEqual({ jsonrpc: '2.0', id: 3, error: { code: -32603, message: 'boom' } })
  })

  it('rejects unknown search sources instead of ignoring them', async () => {
    const { server, calls } = fakeApp()
    const result = await call(server, 'keepindex_search', { query: 'plan', sources: ['files', 'everything'] })
    expect(result.result.isError).toBe(true)
    expect(result.result.content[0]!.text).toContain('Unknown sources: "everything"')
    expect(calls).toHaveLength(0)
  })
})

describe('keepindex MCP server when KeepIndex is unreachable', () => {
  it('names the loopback address it tried and hints at KEEPINDEX_URL instead of a bare fetch error', async () => {
    const fetchImpl = (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch
    const server = createMcpServer({ appUrl: 'http://127.0.0.1:5273/', fetch: fetchImpl, version: 'test' })
    const response = await call(server, 'keepindex_status')
    const text = response.result.content[0]!.text
    expect(response.result.isError).toBe(true)
    expect(text).toContain('http://127.0.0.1:5273')
    expect(text).toContain('not running or not reachable')
    expect(text).toContain('KEEPINDEX_URL')
    expect(text).not.toContain('fetch failed')
  })
})

describe('keepindex_status server version', () => {
  async function statusWith(health: Record<string, unknown>) {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (url.pathname === '/api/health') return Response.json({ status: 'ok', healthScore: 100, ...health })
      return Response.json({ resources: [] })
    }) as typeof fetch
    const server = createMcpServer({ appUrl: 'http://127.0.0.1:5173', fetch: fetchImpl, version: '1.2.0' })
    return (await call(server, 'keepindex_status')).result
  }

  it('reports a matching version without a warning', async () => {
    const result = await statusWith({ version: KEEPINDEX_VERSION })
    expect(result.content[0].text).toContain(`Server version: ${KEEPINDEX_VERSION}`)
    expect(result.content[0].text).not.toContain('Warning')
    expect(result.structuredContent.serverVersion).toBe(KEEPINDEX_VERSION)
    expect(result.structuredContent.versionWarning).toBeNull()
  })

  it('warns when the server version differs', async () => {
    const result = await statusWith({ version: '0.0.1' })
    expect(result.content[0].text).toContain('Server version: 0.0.1')
    expect(result.content[0].text).toContain('Warning: server version 0.0.1 differs')
    expect(result.structuredContent.versionWarning).toContain('differs')
  })

  it('lists every degradedReasons message from the health route', async () => {
    const result = await statusWith({
      status: 'degraded',
      degradedReasons: [
        { code: 'a', message: 'Only 40% of engines answered.' },
        { code: 'b', message: 'Model gateway is slow.' },
      ],
    })
    expect(result.content[0].text).toContain('- Only 40% of engines answered.')
    expect(result.content[0].text).toContain('- Model gateway is slow.')
    expect(result.structuredContent.reasons).toEqual(['Only 40% of engines answered.', 'Model gateway is slow.'])
  })

  it('warns when /api/health reports no version', async () => {
    const result = await statusWith({})
    expect(result.content[0].text).toContain('Server version: unknown')
    expect(result.content[0].text).toContain('Warning: the server did not report a version')
    expect(result.structuredContent.serverVersion).toBeNull()
  })
})
