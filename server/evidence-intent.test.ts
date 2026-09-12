import { expect, it } from 'bun:test'
import { admitsLocalEvidence, admitsSavedEvidence } from './evidence-intent'
it('keeps executable examples out of primary-source claims while preserving document and code search', () => {
  const fixture = { fileName: 'science.test.ts', filePath: '/project/server/science.test.ts' }
  expect(admitsLocalEvidence('Cite authoritative scientific sources about axial tilt', fixture)).toBe(false)
  expect(admitsLocalEvidence('Explain our axial tilt test code', fixture)).toBe(true)
  expect(admitsLocalEvidence('How does this service handle retries?', fixture)).toBe(false)
  expect(admitsLocalEvidence('Compare the official page with my clipping', { fileName: 'Research clipping.md', filePath: '/vault/Research clipping.md' })).toBe(true)
  expect(admitsLocalEvidence('Find original papers on chunking', { fileName: 'quality.md', filePath: '/project/docs/benchmarks/quality.md' })).toBe(false)
})
it('does not launder saved evaluation excerpts or prior answers into primary evidence', () => {
  const fixture = { type: 'saved-excerpt' as const, title: 'correctness-corpus.ts', filePath: '/project/scripts/correctness-corpus.ts' }
  expect(admitsSavedEvidence('Under normative HTTP specifications, is Retry-After required?', fixture)).toBe(false)
  expect(admitsSavedEvidence('Explain my saved correctness corpus test fixture', fixture)).toBe(true)
  expect(admitsSavedEvidence('Quote normative HTTP specifications', { type: 'saved-answer', title: 'A prior answer', filePath: null })).toBe(false)
  expect(admitsSavedEvidence('Explain my saved answer about normative HTTP specifications', { type: 'saved-answer', title: 'A prior answer', filePath: null })).toBe(true)
  expect(admitsSavedEvidence('Quote normative HTTP specifications', { type: 'saved-excerpt', title: 'RFC 9110', filePath: null })).toBe(true)
})
