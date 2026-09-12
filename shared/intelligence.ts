export type IntelligenceTier = 'quick' | 'balanced' | 'deep'
export type IntelligenceChoice = IntelligenceTier | 'auto' | 'selected'
export type IntelligenceConfig = {
  enabled: boolean
  quick: string
  balanced: string
  deep: string
}
export type IntelligenceDecision = {
  tier: IntelligenceTier | 'selected'
  model: string
  reason: string
  thinking: boolean
}
