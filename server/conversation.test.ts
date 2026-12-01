import { describe, expect, it } from 'bun:test'
import { resolveConversation } from './conversation'
import type { QueryRecord } from './database'

const parent = { requestId: 'parent', query: 'How does Cedar Gateway handle timeouts?', mode: 'ai', outcome: 'succeeded', answerText: 'Private source secret: COPPER-841 [L1].', actualModel: 'local-large' } as QueryRecord

describe('grounded conversation continuation', () => {
  it('resolves short follow-ups using accepted turns while keeping their answers out of public retrieval', async () => {
    const result = await resolveConversation(['parent'], 'What about retries?', async () => parent)
    expect(result.retrievalQuery).toContain('Cedar Gateway')
    expect(result.retrievalQuery).toContain('What about retries?')
    expect(result.retrievalQuery).not.toContain('COPPER-841')
    expect(result.context).toContain('NOT factual evidence')
    expect(result.context).toContain('COPPER-841')
    expect(result.parentModel).toBe('local-large')
  })
  it('refuses rejected, deleted, or retained-without-answer records', async () => {
    for (const record of [null, { ...parent, outcome: 'no_evidence' }, { ...parent, answerText: '' }]) {
      await expect(resolveConversation(['parent'], 'More?', async () => record as QueryRecord | null)).rejects.toThrow('unavailable')
    }
  })
  it('bounds history and leaves an independent query independent', async () => {
    await expect(resolveConversation(Array(9).fill('parent'), 'More?', async () => parent)).rejects.toThrow('eight')
    expect(await resolveConversation(undefined, 'New topic', async () => parent)).toEqual({ context: '', retrievalQuery: 'New topic' })
  })
})
