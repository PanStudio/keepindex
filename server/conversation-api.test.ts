import { afterEach, expect, it } from 'bun:test'
import app, { __test__ } from './index'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch; __test__.setKnowledgeIndex([]) })

it('resolves a follow-up from persisted accepted turns and re-retrieves its subject', async () => {
  __test__.setKnowledgeIndex([{
    id: 'cedar:1', filePath: '/vault/cedar.md', fileName: 'cedar.md',
    content: 'Cedar Gateway uses bounded retries for upstream health checks. Cedar Gateway retries failed health probes four times.', startLine: 1, endLine: 1,
  }])
  const prompts: string[] = []
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    if (url.includes('/search?')) return Response.json({ results: [] })
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'test-model' }] })
    if (url.endsWith('/v1/chat/completions')) {
      const body = JSON.parse(String(init?.body))
      prompts.push(body.messages.map((m: { content: string }) => m.content).join('\n'))
      const answer = prompts.length === 1 ? 'Cedar Gateway uses bounded retries for upstream health checks [L1].' : 'Cedar Gateway retries failed health probes four times [L1].'
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
    }
    throw new Error(`Unexpected request: ${url}`)
  }) as typeof fetch
  const root = `conversation-root-${crypto.randomUUID()}`
  const request = (body: object) => app.request('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: 'files', ...body }) })
  await (await request({ query: 'How does Cedar Gateway handle health checks?', requestId: root })).text()
  const response = await request({ query: 'How many times?', conversationIds: [root], requestId: `conversation-child-${crypto.randomUUID()}` })
  const stream = await response.text()
  expect(response.status).toBe(200)
  expect(prompts[1]).toContain('Accepted answer: Cedar Gateway uses bounded retries')
  expect(prompts[1]).toContain('Question: How many times?')
  expect(prompts[1]).toContain('previous citation numbers belong to previous turns')
  expect(stream).toContain('four times [L1]')
  expect(stream).not.toContain('"grounded":false')
  const missing = await request({ query: 'How many times?', conversationIds: ['missing-query'] })
  expect(missing.status).toBe(400)
  expect(await missing.text()).toContain('previous answer is unavailable')
})
