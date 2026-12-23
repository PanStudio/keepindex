import { createDatabaseService } from './database'
import { HELD_OUT_QUESTIONS } from './fixtures/local-search-questions-held-out'
import { QUESTION_NOTES, TUNING_QUESTIONS, type LocalQuestion } from './fixtures/local-search-questions'
import { __test__ } from './index'
import { chunkText, LocalIndexStore, sha1 } from './local-index'
import { deriveLocalRetrievalQueries, derivePrimaryRetrievalQuery } from './retrieval'

/** `small` is a new user's folder. `large` puts the same notes among 400 ordinary ones. */
export type CollectionSize = 'small' | 'large'
export type QuestionOutcome = LocalQuestion & { size: CollectionSize; found: string[]; pass: boolean }

const SUBJECTS = ['the garden fence', 'the car', 'supper', 'the weather', 'a walk', 'the dentist', 'laundry', 'the roof', 'birthdays', 'running',
  'the library', 'the cat', 'insurance', 'letters', 'paint', 'sleep', 'the neighbours', 'shopping', 'the radio', 'the stairs']

function ordinaryNotes(count: number): Record<string, string> {
  const notes: Record<string, string> = {}
  for (let index = 0; index < count; index++) {
    const subject = SUBJECTS[index % SUBJECTS.length]
    notes[`Day ${index + 1}`] = [
      `My notes about ${subject}. People say it matters and I have to tell someone. I did what I could and will use the new list.`,
      `Long day. I wrote about ${subject}, need to make time for it, and want to know how much it will take. Show this to the others.`,
      `Went into town for ${subject}. Got what we need. The file with my saved notes has everything; give it a better name and work on it.`,
    ][index % 3]
  }
  return notes
}

/** Loads the invented notes into a real SQLite index and makes it the active one. */
export async function openQuestionCollection(size: CollectionSize): Promise<void> {
  const service = createDatabaseService({ path: ':memory:' })
  const store = new LocalIndexStore(await service.getHandle())
  const notes = size === 'large' ? { ...QUESTION_NOTES, ...ordinaryNotes(400) } : QUESTION_NOTES
  store.writeFiles(Object.entries(notes).map(([title, body]) => {
    const fileName = `${title}.md`
    const filePath = `/fixtures/questions/${fileName}`
    const text = `# ${title}\n\n${body}\n`
    const metadata = { sourceKind: 'note' as const, extension: '.md', mimeType: 'text/markdown', extractor: 'text' as const, metadataOnly: false, aliases: [], tags: [], outgoingLinks: [], modifiedAt: 1_780_000_000_000 }
    const chunks = chunkText(text).map((chunk) => ({ ...chunk, metadata }))
    return {
      manifest: {
        filePath, resourceId: 'questions', fileName, size: text.length, modifiedAt: metadata.modifiedAt, contentHash: sha1(text),
        extractor: 'text', sourceKind: 'note' as const, extension: '.md', indexedBytes: text.length, status: 'indexed' as const, error: null, chunkCount: chunks.length,
      },
      chunks,
    }
  }))
  __test__.useKnowledgeStore(store)
}

/** Searches the way `/api/ask` does: the same query plan, limit and scorer. */
export function askCollection(question: LocalQuestion, size: CollectionSize): QuestionOutcome {
  const planned = deriveLocalRetrievalQueries(question.ask)
  const primary = planned[0] ?? (derivePrimaryRetrievalQuery(question.ask) || question.ask)
  const results = __test__.searchKnowledgeAcrossQueries(Array.from(new Set([...planned, primary])).slice(0, 3), 12, { target: 'vault' })
  const found = results.map((result) => result.fileName.replace(/\.md$/, ''))
  const pass = question.expect.length === 0 ? found.length === 0 : found.slice(0, 3).some((name) => question.expect.includes(name))
  return { ...question, size, found, pass }
}

export async function runQuestions(set: 'tuning' | 'held-out'): Promise<QuestionOutcome[]> {
  const outcomes: QuestionOutcome[] = []
  for (const size of ['small', 'large'] as const) {
    await openQuestionCollection(size)
    for (const question of set === 'tuning' ? TUNING_QUESTIONS : HELD_OUT_QUESTIONS) outcomes.push(askCollection(question, size))
  }
  return outcomes
}
