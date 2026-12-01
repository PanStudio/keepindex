import { describe, expect, it } from 'bun:test'
import { CORRECTNESS_CORPUS } from './correctness-corpus'
import { gradeAnswer, gradeRetrieval, isInsideDirectory, tallyRetrieval } from './correctness-corpus-grading'

const research = CORRECTNESS_CORPUS.find((entry) => entry.id === 'research-chunking')!
const web = (host: string, index: number) => ({ title: `Source ${index}`, url: `https://${host}/page-${index}`, snippet: 'chunking evaluation' })

describe('retrieval grading', () => {
  it('reports a thin web pack and a missing required local file without any answer', () => {
    const failures = gradeRetrieval(research.expectations, { web: [web('a.example', 1), web('a.example', 2), web('b.example', 3)], local: [] })
    expect(failures).toContain(`web sources 3 < ${research.expectations.minWebSources}`)
    expect(failures.some((failure) => failure.startsWith('distinct web hosts 2'))).toBe(true)
    for (const name of research.expectations.requiredLocalFileNames ?? []) expect(failures).toContain(`missing required local file ${name}`)
  })

  it('passes a pack that meets every retrieval expectation', () => {
    const expectations = { ...research.expectations, evidencePatterns: [], requiredWebUrlPatterns: [] }
    const pack = {
      web: Array.from({ length: Math.max(expectations.minWebSources, 3) }, (_, index) => web(`host${index}.example`, index)),
      local: (expectations.requiredLocalFileNames ?? []).map((fileName) => ({ fileName, content: 'note' })),
    }
    expect(gradeRetrieval(expectations, pack)).toEqual([])
  })
})

describe('answer grading', () => {
  it('keeps the coverage gate and the citation requirement', () => {
    const failures = gradeAnswer(research.expectations, {
      outcome: 'succeeded', answerText: 'text', citationIds: [], error: null,
      grounding: { status: 'strong', citationCoveragePct: 79, invalidCitations: [] },
    }, new Set(['sources', 'done']), 4)
    expect(failures).toContain(`citation coverage 79% < ${research.expectations.minCitationCoveragePct}%`)
    expect(failures).toContain('answer contained no recognized citations')
  })
})

describe('saved pack location and tally', () => {
  it('treats the repository itself and its children as inside, and siblings as outside', () => {
    expect(isInsideDirectory('/work/keepindex', '/work/keepindex/')).toBe(true)
    expect(isInsideDirectory('/work/keepindex/test-results/packs', '/work/keepindex')).toBe(true)
    expect(isInsideDirectory('/work/keepindex-packs', '/work/keepindex')).toBe(false)
  })

  it('counts passes per case and groups failures regardless of their numbers', () => {
    expect(tallyRetrieval([
      { id: 'research-chunking', failures: ['web sources 3 < 5'] },
      { id: 'research-chunking', failures: ['web sources 4 < 5'] },
      { id: 'research-chunking', failures: [] },
    ])).toEqual({ 'research-chunking': { runs: 3, passed: 1, failures: { 'web sources N < N': 2 } } })
  })
})
