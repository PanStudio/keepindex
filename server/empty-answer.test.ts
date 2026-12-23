import { afterEach, describe, expect, it } from 'bun:test'
import { emptyAnswerMessage } from './empty-answer'
import { app } from './index'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

describe('empty answer message', () => {
  it('points at the model when it thinks although it was asked not to', () => {
    expect(emptyAnswerMessage({ model: 'mini/thinker', thought: true, thinkingRequested: false })).toBe(
      'mini/thinker spent its whole reply thinking and gave no answer, although KeepIndex asked it not to think. Choose another model in Settings, or turn thinking off where this model runs.'
    )
  })

  it('points at Deep thinking when KeepIndex asked for it', () => {
    expect(emptyAnswerMessage({ model: 'big', thought: true, thinkingRequested: true })).toBe(
      'big spent its whole reply thinking and gave no answer. Ask again with "Selected model" instead of "Deep thinking", or choose another model in Settings.'
    )
  })

  it('does not blame thinking when there was none', () => {
    expect(emptyAnswerMessage({ model: '', thought: false, thinkingRequested: false })).toBe(
      'The model returned an empty answer. Ask again, or choose another model in Settings.'
    )
  })
})

describe('chat with a model that only thinks', () => {
  it('reports the problem instead of recording an empty success', async () => {
    const requestId = `chat-empty-${crypto.randomUUID()}`
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.includes('/v1/chat/completions')) throw new Error(`Unexpected fetch: ${url}`)
      return new Response(
        'data: {"choices":[{"delta":{"reasoning_content":"still thinking"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    }) as typeof fetch

    const response = await app.request('/api/chat/conversation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello there' }], requestId }),
    })
    const stream = await response.text()
    const { record } = await (await app.request(`/api/queries/${requestId}`)).json() as { record: { outcome: string } }

    expect(stream).toContain('spent its whole reply thinking and gave no answer')
    expect(stream).not.toContain('"type":"done"')
    expect(record.outcome).toBe('interrupted')
  })
})
