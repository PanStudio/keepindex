import type { IntelligenceConfig, IntelligenceDecision } from '../shared/intelligence'
import type { ConnectionModel } from './ai-connections'

export function validateIntelligence(input: unknown): IntelligenceConfig | undefined {
  if (input == null) return undefined
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid intelligence configuration.')
  const config = input as Record<string, unknown>
  if (typeof config.enabled !== 'boolean') throw new Error('Intelligence enabled must be a boolean.')
  for (const tier of ['quick', 'balanced', 'deep']) {
    if (typeof config[tier] !== 'string' || (config[tier] as string).length > 240 || /[\r\n\0]/.test(config[tier] as string)) {
      throw new Error(`Invalid ${tier} model.`)
    }
  }
  return { enabled: config.enabled, quick: (config.quick as string).trim(), balanced: (config.balanced as string).trim(), deep: (config.deep as string).trim() }
}

/** Routing never changes the active connection/model and never selects an
 * unadvertised model. Explicit selection remains available for repeatable runs. */
export function chooseIntelligence(input: {
  query: string; mode: 'ai' | 'research'; choice?: unknown; selectedModel: string
  config?: IntelligenceConfig; models: ConnectionModel[]; local: boolean; parentModel?: string
}): IntelligenceDecision {
  const selected = { tier: 'selected' as const, model: input.selectedModel, reason: 'Selected model', thinking: false }
  if (input.choice == null || input.choice === 'selected') return selected
  if (!['auto', 'quick', 'balanced', 'deep'].includes(String(input.choice))) throw new Error('Unknown intelligence tier.')
  if (!input.local || !input.config?.enabled) throw new Error('Enable local model tiers in Settings first.')
  const tier = input.choice === 'auto'
    ? input.mode === 'research' || /\b(?:deep research|in.depth|systematic|trade.?offs?|design.{0,60}(?:experiment|architecture)|compare.{0,80}(?:across|strategies))\b/i.test(input.query)
      ? 'deep'
      : /\b(?:compare|explain|why|analy[sz]e|synthesi[sz]e|debug|plan)\b/i.test(input.query) || input.query.trim().split(/\s+/).length > 28
        ? 'balanced' : 'quick'
    : input.choice as 'quick' | 'balanced' | 'deep'
  const requested = input.config[tier]
  // Ordinary follow-ups keep the previously selected model. Explicit tier
  // changes and genuinely deeper questions can escalate the conversation.
  const model = input.choice === 'auto' && input.parentModel && tier !== 'deep'
    ? input.parentModel : requested
  const advertised = input.models.find((candidate) => candidate.id === model)
  if (!advertised) throw new Error(`The ${tier} model is unavailable on the current local connection. Choose a model in Settings.`)
  return { tier, model, thinking: tier === 'deep' && advertised.isReasoning,
    reason: model === input.parentModel ? 'Continuing with the conversation model' : tier === 'deep' ? 'Research and complex synthesis' : tier === 'balanced' ? 'Explanation and comparison' : 'Quick focused question' }
}
