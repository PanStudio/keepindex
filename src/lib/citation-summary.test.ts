import { describe, expect, it } from 'bun:test'
import { citationSummary } from './citation-summary'

describe('citation summary', () => {
  it('says what was not checked', () => {
    expect(citationSummary(92, true)).toBe('Citations on 92% of claims. KeepIndex did not check that these notes answer your question.')
  })

  it('does not call web pages notes', () => {
    expect(citationSummary(100, false)).toBe('Citations on 100% of claims. KeepIndex did not check that these sources answer your question.')
  })
})
