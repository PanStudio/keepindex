import { describe, expect, it } from 'bun:test'
import { degradedReasons } from './health-reasons'

const healthy = { llmOk: true, searxngOk: true, databaseOk: true, unmountedResources: [], engineCoverage: 1, downEngines: [] }

describe('health degraded reasons', () => {
  it('reports nothing for a healthy installation', () => {
    expect(degradedReasons(healthy)).toEqual([])
  })

  it('names unmounted resources and how to fix them', () => {
    const [reason] = degradedReasons({ ...healthy, unmountedResources: ['old vault', 'projects'] })
    expect(reason?.code).toBe('resource-unmounted')
    expect(reason?.message).toContain('2 knowledge resources are not mounted: old vault, projects')
    expect(reason?.message).toContain('remove them in Knowledge resources')
  })

  it('explains thin engine coverage with the failing engines and their reasons', () => {
    const [reason] = degradedReasons({ ...healthy, engineCoverage: 0.4, downEngines: [{ engine: 'google', reason: 'access denied' }] })
    expect(reason).toEqual({ code: 'search-engines-degraded', message: expect.stringContaining('Only 40% of web search engines answered; failing: google (access denied)') })
  })

  it('does not blame engines when SearXNG itself is unreachable', () => {
    expect(degradedReasons({ ...healthy, searxngOk: false, engineCoverage: 0 }).map((reason) => reason.code)).toEqual(['search-unreachable'])
  })
})
