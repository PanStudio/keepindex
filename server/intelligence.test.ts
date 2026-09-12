import { describe, expect, it } from 'bun:test'
import { chooseIntelligence, validateIntelligence } from './intelligence'

const models = [
  { id: 'quick-model', aliases: [], tags: [], isReasoning: false },
  { id: 'balanced-model', aliases: [], tags: [], isReasoning: false },
  { id: 'deep-model', aliases: [], tags: [], isReasoning: true },
]
const input = { query: 'What port is used?', mode: 'ai' as const, choice: 'auto', selectedModel: 'balanced-model', models, local: true,
  config: { enabled: true, quick: 'quick-model', balanced: 'balanced-model', deep: 'deep-model' } }

describe('local intelligence routing', () => {
  it('routes simple questions, explanations, and research to the configured tiers', () => {
    expect(chooseIntelligence(input)).toMatchObject({ tier: 'quick', model: 'quick-model', thinking: false })
    expect(chooseIntelligence({ ...input, query: 'Explain why the server needs this timeout' })).toMatchObject({ tier: 'balanced', model: 'balanced-model' })
    expect(chooseIntelligence({ ...input, mode: 'research' })).toMatchObject({ tier: 'deep', model: 'deep-model', thinking: true })
  })
  it('preserves explicit selection, conversational continuity, and explicit escalation', () => {
    expect(chooseIntelligence({ ...input, choice: 'selected', mode: 'research' }).model).toBe('balanced-model')
    expect(chooseIntelligence({ ...input, choice: undefined }).model).toBe('balanced-model')
    expect(chooseIntelligence({ ...input, parentModel: 'balanced-model' }).model).toBe('balanced-model')
    expect(chooseIntelligence({ ...input, parentModel: 'balanced-model', choice: 'deep' }).model).toBe('deep-model')
  })
  it('never routes to remote, disabled, unknown, or unavailable models', () => {
    expect(() => chooseIntelligence({ ...input, local: false })).toThrow('local')
    expect(() => chooseIntelligence({ ...input, config: undefined })).toThrow('Settings')
    expect(() => chooseIntelligence({ ...input, models: [] })).toThrow('unavailable')
    expect(() => chooseIntelligence({ ...input, choice: 'invented' })).toThrow('Unknown')
    expect(() => validateIntelligence({ ...input.config, enabled: 'yes' })).toThrow()
  })
})
