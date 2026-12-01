import { describe, expect, it } from 'bun:test'
import { liveReleaseMismatch, unsupportedEvidenceLiterals } from './evidence-validation'

describe('citation support beyond identifier coverage', () => {
  it('rejects invented versions and code even when the citation ID resolves', () => {
    expect(unsupportedEvidenceLiterals(['Version 1.2.0 adds `context(scope="library")` [1].'], ['Version 0.4.7 adds safer keyboard controls.'], [])).toEqual(['context(scope="library")', '1.2.0'])
  })
  it('checks the cited passage, rather than accepting a literal anywhere in the pack', () => {
    expect(unsupportedEvidenceLiterals(['The `extensions run` command is available [L1].'], ['extensions run'], ['Safer keyboard controls'])).toEqual(['extensions run'])
  })
  it('accepts supported identifiers, dates, and combined citations', () => {
    expect(unsupportedEvidenceLiterals(['Version v0.4.7 was published 2026-09-11 and adds `extensions run` [1, L1].'], ['tag_name: v0.4.7; published_at: 2026-09-11'], ['extensions run'])).toEqual([])
  })
  it('allows the question cutoff only when explicitly restated as framing', () => {
    const query = 'As of 2026-08-28, what is the latest release?'
    const evidence = ['Version 1.4.0 was published 2026-08-20.']
    expect(unsupportedEvidenceLiterals(['As of 2026-08-28, version 1.4.0 is latest [1].'], evidence, [], [], query)).toEqual([])
    expect(unsupportedEvidenceLiterals(['It was published 2026-08-28 [1].'], evidence, [], [], query)).toEqual(['2026-08-28'])
    expect(unsupportedEvidenceLiterals(['As of 2026-08-29, version 1.4.0 is latest [1].'], evidence, [], [], query)).toEqual(['2026-08-29'])
  })
  it('checks full publication timestamps instead of skipping the date before T', () => {
    const evidence = ['published_at: 2026-09-11T01:25:03Z']
    expect(unsupportedEvidenceLiterals(['Published 2025-01-15T01:15:27Z [1].'], evidence, [])).toEqual(['2025-01-15T01:15:27Z'])
    expect(unsupportedEvidenceLiterals(['Published 2026-09-11T01:15:27Z [1].'], evidence, [])).toEqual(['2026-09-11T01:15:27Z'])
    expect(unsupportedEvidenceLiterals(['Published 2026-09-11T01:25:03Z [1].'], evidence, [])).toEqual([])
    expect(unsupportedEvidenceLiterals(['Published 2026-09-11 [1].'], evidence, [])).toEqual([])
  })
  it('rejects a latest-release answer that ignores the available current version', () => {
    const sources = [{ snippet: 'Live GitHub release record: tag_name: v2.8.1; published_at: 2026-09-11' }]
    expect(liveReleaseMismatch('latest widget-tool release', 'Latest version is 1.0.0 [1].', sources)).toContain('2.8.1')
    expect(liveReleaseMismatch('latest widget-tool release', 'Latest version is 2.8.1 [1].', sources)).toBeNull()
  })
})

describe('question cutoff premises', () => {
  const query = 'Compare the saved note and the live page as of 2026-08-28.'
  const web = ['Live page text without any date.']

  it('accepts the cutoff restated inside an Unknown: evidence gap', () => {
    expect(unsupportedEvidenceLiterals(['Unknown: no source is dated 2026-08-28 [1].'], web, [], [], query)).toEqual([])
  })

  it('accepts the cutoff in an Unknown: gap that follows a bold label', () => {
    expect(unsupportedEvidenceLiterals(['*   **Staleness:** Unknown: nothing in the sources is dated after 2026-08-28 [1].'], web, [], [], query)).toEqual([])
  })

  it('still rejects the cutoff asserted before an Unknown: marker', () => {
    expect(unsupportedEvidenceLiterals(['Updated 2026-08-28; Unknown: author [1].'], web, [], [], query)).toEqual(['2026-08-28'])
  })

  it('still rejects the cutoff asserted as a fact outside a premise or gap', () => {
    expect(unsupportedEvidenceLiterals(['The page was updated on 2026-08-28 [1].'], web, [], [], query)).toEqual(['2026-08-28'])
  })

  it('still rejects an Unknown: line that introduces a different date', () => {
    expect(unsupportedEvidenceLiterals(['Unknown: the page changed on 2026-08-21 [1].'], web, [], [], query)).toEqual(['2026-08-21'])
  })
})
