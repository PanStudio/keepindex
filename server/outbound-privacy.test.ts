import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import app, { __test__ } from './index'
import { deriveDiscoveryQueries } from './retrieval'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  __test__.setKnowledgeIndex([])
})

describe('outbound query privacy boundaries', () => {
  // (a) /api/ask with target=vault never calls /search?
  it('(a) /api/ask with target=vault never calls /search?', async () => {
    const outboundSearches: string[] = []
    const requestId = `vault-privacy-${crypto.randomUUID()}`

    __test__.setKnowledgeIndex([{
      id: 'vault:local-1',
      filePath: '/home/user/vault/notes.md',
      fileName: 'notes.md',
      content: 'Local knowledge note regarding SQLite architecture.',
      startLine: 1,
      endLine: 5,
    }])

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        outboundSearches.push(url)
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"Answer from local vault."}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'SQLite architecture',
        target: 'vault',
        requestId,
      }),
    })

    expect(response.status).toBe(200)
    await response.text()

    expect(outboundSearches).toHaveLength(0)
  })

  // (b) /api/ask with a local index hit and a saved Collections item present never puts local passage text,
  // saved item text, file paths, or history URLs into any /search? query
  it('(b) /api/ask never leaks local passage text, saved item text, file paths, or history URLs into /search?', async () => {
    const LOCAL_MARKER = 'zx-private-marker-7731-local-wal'
    const LOCAL_FILE_PATH = '/home/user/vault/zx-private-secret-notes.md'
    const SAVED_TITLE_MARKER = 'zx-private-marker-8842-saved-title'
    const SAVED_TEXT_MARKER = 'zx-private-marker-9953-saved-excerpt'
    const PRIVATE_HISTORY_URL = 'https://internal.example.org/private/zx-private-history-7711'

    __test__.setKnowledgeIndex([{
      id: 'vault:secret-doc',
      filePath: LOCAL_FILE_PATH,
      fileName: 'zx-private-secret-notes.md',
      content: `Highly sensitive internal engineering notes containing ${LOCAL_MARKER}.`,
      startLine: 1,
      endLine: 10,
    }])

    // Create a saved Collections item in the library
    await app.request('/api/library/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset: 'complete',
        kind: 'note',
        title: `Private Collection ${SAVED_TITLE_MARKER}`,
        note: `Internal note containing ${SAVED_TEXT_MARKER}`,
        capture: {
          question: 'What is WAL?',
          mode: 'ai',
          answerMarkdown: `Draft answer containing ${SAVED_TEXT_MARKER}`,
          sources: {
            web: [{
              title: 'Internal Intranet Page',
              url: PRIVATE_HISTORY_URL,
              snippet: 'confidential intranet snippet',
              kind: 'history',
              sourceType: 'history',
            }],
            local: [],
          },
        },
      }),
    })

    const outboundSearchUrls: string[] = []

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        outboundSearchUrls.push(url)
        return new Response(
          JSON.stringify({
            results: [{
              title: 'Public SQLite Documentation',
              url: 'https://sqlite.org/wal.html',
              content: 'Write-ahead logging is a state-of-the-art approach to transactional recovery.',
            }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"WAL checkpoints flush log pages."}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'How do SQLite WAL checkpoints work?',
        requestId: `outbound-leak-test-${crypto.randomUUID()}`,
      }),
    })

    expect(response.status).toBe(200)
    await response.text()

    // Assert that outbound searches occurred, but NONE contain any private markers
    expect(outboundSearchUrls.length).toBeGreaterThan(0)

    for (const url of outboundSearchUrls) {
      expect(url).not.toContain(LOCAL_MARKER)
      expect(url).not.toContain(LOCAL_FILE_PATH)
      expect(url).not.toContain('zx-private-secret-notes.md')
      expect(url).not.toContain(SAVED_TITLE_MARKER)
      expect(url).not.toContain(SAVED_TEXT_MARKER)
      expect(url).not.toContain(PRIVATE_HISTORY_URL)
      expect(url).not.toContain('zx-private-history-7711')
    }
  })

  // (c) /api/research gap-fill with private evidence in context does not search outbound (allowOutboundGapSearch)
  it('(c) /api/research gap-fill with private evidence in context does not search outbound', async () => {
    const GAP_QUERY = 'zx-synthetic-gap-fill-query-4921'
    const outboundSearches: string[] = []

    __test__.setKnowledgeIndex([{
      id: 'vault:research-note',
      filePath: '/home/user/vault/wal-research.md',
      fileName: 'wal-research.md',
      content: 'Local evidence for research: SQLite WAL concurrency analysis.',
      startLine: 1,
      endLine: 8,
    }])

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        outboundSearches.push(url)
        return new Response(
          JSON.stringify({
            results: [{
              title: 'Public Result',
              url: 'https://example.com/wal',
              content: 'WAL mode basics',
            }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }

      if (url.includes('/v1/chat/completions')) {
        const bodyText = typeof init?.body === 'string' ? init.body : ''
        // If this is the gap-fill analyzer prompt
        if (bodyText.includes('Analyze the gathered research evidence') || bodyText.includes('RESEARCH_QUERY')) {
          return new Response(
            JSON.stringify({
              choices: [{
                message: {
                  content: JSON.stringify({
                    summary: 'Analyzed initial evidence',
                    gaps: [GAP_QUERY],
                  }),
                },
              }],
              usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }

        // Final synthesis stream
        return new Response(
          'data: {"choices":[{"delta":{"content":"Research synthesis complete."}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }

      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const response = await app.request('/api/research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'WAL checkpoint concurrency',
        requestId: `research-gap-test-${crypto.randomUUID()}`,
      }),
    })

    expect(response.status).toBe(200)
    await response.text()

    // Assert that the gap query was NEVER issued outbound because private evidence was in context
    for (const url of outboundSearches) {
      expect(url).not.toContain(GAP_QUERY)
    }
  })

  // (d) /api/search with library: only (target=saved) never calls /search?
  it('(d) /api/search with target=saved never calls /search?', async () => {
    const outboundSearches: string[] = []

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        outboundSearches.push(url)
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    // Test GET /api/search with target=saved
    const getRes = await app.request('/api/search?q=test&target=saved')
    expect(getRes.status).toBe(200)

    // Test POST /api/search with target=saved
    const postRes = await app.request('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'test', target: 'saved' }),
    })
    expect(postRes.status).toBe(200)

    expect(outboundSearches).toHaveLength(0)
  })

  // (e) the outgoing query for a public search equals the user's query or a documented expansion of it
  it('(e) outgoing query for a public search equals the user query or deriveDiscoveryQueries expansion', async () => {
    const userQuery = 'How does PostgreSQL multi-version concurrency control work?'
    const expectedQueries = new Set(deriveDiscoveryQueries(userQuery).concat(userQuery))
    const capturedQueries: string[] = []

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (urlStr.includes('/search?')) {
        const parsedUrl = new URL(urlStr, 'http://localhost')
        const q = parsedUrl.searchParams.get('q')
        if (q) capturedQueries.push(q)
        return new Response(
          JSON.stringify({
            results: [{
              title: 'SQLite WAL',
              url: 'https://sqlite.org/wal.html',
              content: 'WAL checkpoints info',
            }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (urlStr.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"WAL answer."}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: userQuery,
        requestId: `expansion-test-${crypto.randomUUID()}`,
      }),
    })

    expect(response.status).toBe(200)
    await response.text()

    expect(capturedQueries.length).toBeGreaterThan(0)
    for (const q of capturedQueries) {
      expect(expectedQueries.has(q)).toBe(true)
    }
  })
})
