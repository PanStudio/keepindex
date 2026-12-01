import { useState } from 'react'
import { useSettingsStore } from '@/stores/settings-store'
import type { IntelligenceConfig } from '../../shared/intelligence'

export function IntelligenceSettings() {
  const connection = useSettingsStore((s) => s.aiConnection)
  const models = useSettingsStore((s) => s.availableModels)
  const fetchModels = useSettingsStore((s) => s.fetchModels)
  const setChoice = useSettingsStore((s) => s.setIntelligenceChoice)
  const [draft, setDraft] = useState<IntelligenceConfig>(() => connection?.intelligence ?? { enabled: false, quick: '', balanced: '', deep: '' })
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  if (connection?.scope !== 'local') return null
  const save = async () => {
    setPending(true)
    try {
      const response = await fetch('/api/ai/intelligence', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      const data = await response.json() as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Could not save model tiers.')
      await fetchModels()
      setChoice(draft.enabled ? 'auto' : 'selected')
      setStatus('Model tiers saved.')
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save model tiers.') }
    finally { setPending(false) }
  }
  return (
    <section className="mt-4 space-y-3 border-t border-border/70 pt-4" aria-label="Local model tiers">
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        Match intelligence to the question
        <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground">Quick answers, thoughtful explanations, and deep research use the models you choose on this computer. Follow-ups stay with their conversation model unless you ask for deeper work.</p>
      {(['quick', 'balanced', 'deep'] as const).map((tier) => (
        <label key={tier} className="grid gap-1 text-xs">
          <span className="font-medium">{tier === 'quick' ? 'Quick · focused lookups' : tier === 'balanced' ? 'Balanced · explanation and comparison' : 'Deep · thinking and research'}</span>
          <select aria-label={`${tier} model`} value={draft[tier]} onChange={(e) => setDraft({ ...draft, [tier]: e.target.value })} className="min-w-0 rounded-lg border border-border bg-muted/40 p-2 font-mono text-xs">
            <option value="">Choose a model</option>
            {models.filter((model) => !/embed|rerank/i.test(model.id) && (tier !== 'deep' || model.isReasoning)).map((model) => <option key={model.id}>{model.id}</option>)}
          </select>
        </label>
      ))}
      <button type="button" disabled={pending} onClick={() => void save()} className="rounded-full bg-foreground px-4 py-2 text-xs font-medium text-background disabled:opacity-50">{pending ? 'Saving…' : 'Save model tiers'}</button>
      {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
    </section>
  )
}

export function IntelligenceChoice() {
  const config = useSettingsStore((s) => s.aiConnection?.intelligence)
  const choice = useSettingsStore((s) => s.intelligenceChoice)
  const setChoice = useSettingsStore((s) => s.setIntelligenceChoice)
  if (!config?.enabled) return null
  return <select aria-label="Answer intelligence" value={choice} onChange={(e) => setChoice(e.target.value as typeof choice)} className="max-w-36 rounded-full border border-border bg-card px-2 py-1.5 text-xs">
    <option value="auto">Auto intelligence</option><option value="quick">Quick</option><option value="balanced">Balanced</option><option value="deep">Deep thinking</option><option value="selected">Selected model</option>
  </select>
}
