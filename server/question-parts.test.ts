import { describe, expect, it } from 'bun:test'
import { extractQuestionParts, formatQuestionParts } from './question-parts'

describe('question parts', () => {
  it('keeps each sentence of a multi-part question verbatim and in order', () => {
    expect(extractQuestionParts('Is a server required to send Retry-After with 429? May it send it with 503, and what forms are valid? Quote RFC levels.'))
      .toEqual(['Is a server required to send Retry-After with 429?', 'May it send it with 503, and what forms are valid?', 'Quote RFC levels.'])
  })

  it('adds nothing for a single question or an empty query', () => {
    expect(formatQuestionParts('What do my notes say about indexing?')).toBe('')
    expect(formatQuestionParts('   ')).toBe('')
  })

  it('does not split version numbers or abbreviations followed by lowercase text', () => {
    expect(extractQuestionParts('What changed in v1.2. and why? Compare it with the previous release notes.'))
      .toEqual(['What changed in v1.2. and why?', 'Compare it with the previous release notes.'])
  })
})
