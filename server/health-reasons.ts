/** Why /api/health reports a degraded state, in terms an operator can act on. */
export type DegradedReason = {
  code: 'ai-unreachable' | 'search-unreachable' | 'database-error' | 'resource-unmounted' | 'search-engines-degraded'
  message: string
}

export type HealthInputs = {
  llmOk: boolean
  searxngOk: boolean
  databaseOk: boolean
  unmountedResources: readonly string[]
  /** 0..1 share of known search engines that answered the latest search. */
  engineCoverage: number
  downEngines: ReadonlyArray<{ engine: string; reason: string }>
}

/** Below this share of answering engines, web evidence is too thin to call healthy. */
export const MIN_ENGINE_COVERAGE = 0.5

const MAX_LISTED = 4

function listed(names: readonly string[]): string {
  const shown = names.slice(0, MAX_LISTED).join(', ')
  return names.length > MAX_LISTED ? `${shown} and ${names.length - MAX_LISTED} more` : shown
}

/** Every condition that makes health degraded; an empty list means ok. */
export function degradedReasons(input: HealthInputs): DegradedReason[] {
  const reasons: DegradedReason[] = []
  if (!input.llmOk) reasons.push({ code: 'ai-unreachable', message: 'The selected AI connection did not answer.' })
  if (!input.searxngOk) reasons.push({ code: 'search-unreachable', message: 'The local SearXNG service did not answer.' })
  if (!input.databaseOk) reasons.push({ code: 'database-error', message: 'The local database check failed.' })
  if (input.unmountedResources.length > 0) {
    const count = input.unmountedResources.length
    reasons.push({
      code: 'resource-unmounted',
      message: `${count} knowledge ${count === 1 ? 'resource is' : 'resources are'} not mounted: ${listed(input.unmountedResources)}. Mount ${count === 1 ? 'it' : 'them'} again or remove ${count === 1 ? 'it' : 'them'} in Knowledge resources.`,
    })
  }
  if (input.searxngOk && input.engineCoverage < MIN_ENGINE_COVERAGE) {
    const down = input.downEngines.map(({ engine, reason }) => `${engine} (${reason})`)
    reasons.push({
      code: 'search-engines-degraded',
      message: `Only ${Math.round(input.engineCoverage * 100)}% of web search engines answered${down.length ? `; failing: ${listed(down)}` : ''}. Blocked engines recover on their own after a cooldown.`,
    })
  }
  return reasons
}
