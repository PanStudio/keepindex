import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { __test__, type KnowledgeChunk } from './index'
import { askCollection, openQuestionCollection } from './local-search-harness'
import { TUNING_QUESTIONS } from './fixtures/local-search-questions'

const { searchKnowledge, setKnowledgeIndex } = __test__

function note(title: string, content: string): KnowledgeChunk {
  return {
    id: title, filePath: `/fixtures/terms/${title}.md`, fileName: `${title}.md`, content, startLine: 1, endLine: 1,
    metadata: { sourceKind: 'note', extension: '.md', modifiedAt: 1_780_000_000_000 },
  }
}

const titles = (query: string) => searchKnowledge(query).map((result) => result.fileName.replace(/\.md$/, ''))

afterAll(() => setKnowledgeIndex([]))

describe('short technical terms in local search', () => {
  beforeAll(() => setKnowledgeIndex([
    note('disk', 'Slow I/O on the shared disk.'),
    note('ranks', 'MPI-IO writes one shared file.'),
    note('language c', 'Written in C, with one header.'),
    note('language cpp', 'Written in C++, with templates.'),
    note('language cs', 'Written in C#, with records.'),
    note('language r', 'Written in R, with one plot.'),
    note('language go', 'Written in Go, with channels.'),
    note('assistant', 'AI drafts the summary.'),
    note('screen', 'The UI needs a larger button.'),
    note('signal', 'The 5G mast is far away.'),
    note('drive', 'Copy it to C:\\temp and /c/work, then run a.c again.'),
    note('contraction', "It isn't R's fault, and the e-mail said so."),
  ]))

  it.each([
    ['I/O', ['disk', 'ranks']],
    ['IO', ['disk', 'ranks']],
    ['i/o', ['disk', 'ranks']],
    ['C', ['language c']],
    ['C++', ['language cpp']],
    ['C#', ['language cs']],
    ['R', ['language r']],
    ['Go', ['language go']],
    ['AI', ['assistant']],
    ['UI', ['screen']],
    ['5G', ['signal']],
  ])('finds %s and nothing that only looks like it', (query, expected) => {
    expect(titles(query).sort()).toEqual(expected)
  })

  it('does not treat the words a and I as terms', () => {
    expect(titles('what can I do with a button?')).toEqual(['screen'])
  })

  it('does not fall back to other notes when the short term is missing', () => {
    expect(titles('written in F#')).toEqual([])
    expect(titles('written in G++')).toEqual([])
    expect(titles('written in R&D')).toEqual([])
    expect(titles('what is written in D?')).toEqual([])
  })
})

describe('filler and absent words in local search', () => {
  beforeAll(() => setKnowledgeIndex([
    note('sourdough', 'Flour, water and salt. Fold four times.'),
    note('motorcycle trip', 'Three days on the motorcycle along the coast.'),
    note('release notes', 'Release notes for the spring version.'),
    note('release party', 'The release party is on Friday.'),
    note('show and tell', 'Bring one object for show and tell.'),
  ]))

  it('answers when the question is mostly filler', () => {
    for (const query of ['What do my notes say about sourdough?', 'How do I make sourdough?', 'Tell me about sourdough']) {
      expect(titles(query)).toEqual(['sourdough'])
    }
  })

  it('accepts one word the notes do not use', () => {
    expect(titles('sourdough hydration')).toEqual(['sourdough'])
  })

  it('does not accept a note that shares one word of two', () => {
    expect(titles('motorcycle insurance')).toEqual([])
    expect(titles('party music')).toEqual([])
  })

  it('finds nothing when most of the question is missing from the notes', () => {
    expect(titles('How do I replace the carburetor gasket on my motorcycle?')).toEqual([])
    expect(titles('What do my notes say about beekeeping?')).toEqual([])
  })

  it('still ranks by filler words that name a note', () => {
    expect(titles('release notes')[0]).toBe('release notes')
    expect(titles('show and tell')).toEqual(['show and tell'])
  })
})

describe.each(['small', 'large'] as const)('invented questions on a %s collection', (size) => {
  beforeAll(() => openQuestionCollection(size))

  it.each(TUNING_QUESTIONS.map((question) => [question.ask, question] as const))('%s', (_ask, question) => {
    const outcome = askCollection(question, size)
    expect({ pass: outcome.pass, found: outcome.found }).toMatchObject({ pass: true })
  })
})
