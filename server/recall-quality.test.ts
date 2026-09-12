/**
 * Labeled saved-knowledge recall benchmark (docs/HANDOFF-NEXT-SESSION.md item 4).
 *
 * Thirty saved items with one unique, invented fact each: twenty are meant to
 * be found by `library.recall`, ten exercise the exclusion rules the brief
 * requires (archived, trashed, failed-draft, pointer-only). Recall@5 and MRR
 * are computed over the twenty findable items and the numbers are printed so
 * docs/benchmarks/2026-09-11-v1.2/quality.md can report the deterministic run.
 */
import { describe, expect, it } from 'bun:test'
import { createDatabaseService } from './database'
import { createLibraryService } from './library'
import type { SaveCapture } from '../shared/library-policy'

function webCapture(question: string, fact: string, url: string): SaveCapture {
  return {
    question,
    mode: 'ai',
    answerMarkdown: `${fact} [1]`,
    answerStatus: 'accepted',
    sources: { web: [{ title: question, url, snippet: fact, evidenceKind: 'fetched' }], local: [] },
    capturedAt: 1_789_000_000_000,
  }
}

function localCapture(question: string, fact: string, filePath: string): SaveCapture {
  return {
    question,
    mode: 'ai',
    answerMarkdown: `${fact} [L1]`,
    answerStatus: 'accepted',
    sources: { web: [], local: [{ filePath, fileName: filePath.split('/').pop()!, content: fact }] },
    capturedAt: 1_789_000_000_000,
  }
}

function proseCapture(question: string, fact: string): SaveCapture {
  return { question, mode: 'ai', answerMarkdown: fact, answerStatus: 'accepted', sources: { web: [], local: [] }, capturedAt: 1_789_000_000_000 }
}

async function openLibrary() {
  const service = createDatabaseService({ path: ':memory:' })
  const library = createLibraryService({ getDb: service.getHandle })
  return { service, library }
}

type Findable = { id: string; query: string; build: () => Promise<string> }

describe('saved-knowledge recall quality (labeled 30-item set)', () => {
  it('reaches the recorded Recall@5 and MRR on the findable set, and the exclusion rules hold', async () => {
    const { library } = await openLibrary()
    const findable: Findable[] = []

    // -- 6 web-excerpt items -------------------------------------------------
    const webFacts: Array<[string, string, string]> = [
      ['What port does the Harrier-09 gateway listen on?', 'The Harrier-09 gateway listens on port 8743 by default.', 'https://example.org/harrier-09'],
      ['What is the Falcon-22 retry budget?', 'Falcon-22 retries a failed request at most 4 times with exponential backoff.', 'https://example.org/falcon-22'],
      ['How long does a Osprey-15 session token last?', 'An Osprey-15 session token expires after 17 minutes of inactivity.', 'https://example.org/osprey-15'],
      ['What checksum does Basalt-31 use for manifests?', 'Basalt-31 manifests are checksummed with a 64-bit FNV hash.', 'https://example.org/basalt-31'],
      ['What is the Driftwood-04 batch size?', 'Driftwood-04 commits indexing batches of exactly 48 files at a time.', 'https://example.org/driftwood-04'],
      ['What cache TTL does Lantern-77 use?', 'Lantern-77 caches provider health checks for 2500 milliseconds.', 'https://example.org/lantern-77'],
    ]
    for (const [question, fact, url] of webFacts) {
      findable.push({
        id: question,
        query: fact.split(' ').slice(0, 6).join(' '),
        build: async () => (await library.saveItem({ preset: 'complete', capture: webCapture(question, fact, url) })).item.id,
      })
    }

    // -- 6 local-excerpt items ------------------------------------------------
    const localFacts: Array<[string, string, string]> = [
      ['Where does Marrow-18 store its checkpoint file?', 'Marrow-18 writes its checkpoint to /data/marrow-18/checkpoint.json.', '/vault/marrow-18.md'],
      ['How many workers does Thistle-02 spawn?', 'Thistle-02 spawns exactly 6 extraction workers by default.', '/vault/thistle-02.md'],
      ['What timeout does Quarry-55 use for hydration?', 'Quarry-55 bounds hydration fetches to 2200 milliseconds.', '/vault/quarry-55.md'],
      ['What license governs the Pennon-41 patch?', 'The Pennon-41 patch is released under the MIT license.', '/vault/pennon-41.md'],
      ['What is the Gully-63 backup retention window?', 'Gully-63 keeps nightly backups for 21 days before pruning.', '/vault/gully-63.md'],
      ['Which port does the Ashgrove-08 health probe use?', 'The Ashgrove-08 health probe listens on port 9112.', '/vault/ashgrove-08.md'],
    ]
    for (const [question, fact, filePath] of localFacts) {
      findable.push({
        id: question,
        query: fact.split(' ').slice(0, 6).join(' '),
        build: async () => (await library.saveItem({ preset: 'complete', capture: localCapture(question, fact, filePath) })).item.id,
      })
    }

    // -- 4 note-only items -----------------------------------------------------
    const noteFacts: Array<[string, string]> = [
      ['Bramblewick reminder', 'Bramblewick rotates its signing key on the 3rd of every month.'],
      ['Corvid outage note', 'Corvid had a 40-minute outage caused by a stuck migration lock.'],
      ['Finchley follow-up', 'Finchley needs its nightly job moved off the 02:00 UTC slot.'],
      ['Heron access note', 'Heron access requires a ticket approved by the platform team.'],
    ]
    for (const [title, note] of noteFacts) {
      findable.push({
        id: title,
        query: note.split(' ').slice(0, 6).join(' '),
        build: async () => (await library.createNote({ title, note })).id,
      })
    }

    // -- 4 prose-only answer items (no retained excerpts at all) --------------
    const proseFacts: Array<[string, string]> = [
      ['What does Inkwell do on restart?', 'Inkwell replays its write-ahead log fully before accepting new requests on restart.'],
      ['How does Spindrift rank candidates?', 'Spindrift ranks candidates by a weighted blend of recency and BM25 score.'],
      ['What happens when Wrenfield loses its model?', 'Wrenfield falls back to lexical-only search when its model endpoint is unreachable.'],
      ['What does Cobblestone redact?', 'Cobblestone redacts any settings key containing key, token, secret, or authorization.'],
    ]
    for (const [question, fact] of proseFacts) {
      findable.push({
        id: question,
        query: fact.split(' ').slice(0, 6).join(' '),
        build: async () => (await library.saveItem({ preset: 'prose', capture: proseCapture(question, fact) })).item.id,
      })
    }

    expect(findable.length).toBe(20)
    const goldIds = new Map<string, string>()
    for (const entry of findable) goldIds.set(entry.id, await entry.build())

    // -- Recall@5 and MRR over the findable set --------------------------------
    const ranks: number[] = []
    for (const entry of findable) {
      const goldId = goldIds.get(entry.id)!
      const results = await library.recall(entry.query, { limit: 30 })
      const position = results.findIndex((candidate) => candidate.itemId === goldId || candidate.savedIn.includes(goldId))
      ranks.push(position === -1 ? -1 : position + 1)
    }

    const hitsAt5 = ranks.filter((rank) => rank > 0 && rank <= 5).length
    const recallAt5 = hitsAt5 / ranks.length
    const mrr = ranks.reduce((total, rank) => total + (rank > 0 ? 1 / rank : 0), 0) / ranks.length
    const misses = findable.filter((_, index) => ranks[index] === -1).map((entry) => entry.id)

    console.log('[recall-quality]', JSON.stringify({ items: ranks.length, recallAt5: Number(recallAt5.toFixed(3)), mrr: Number(mrr.toFixed(3)), ranks, misses }))

    // Recorded from this fixed, deterministic run. Lowering either number
    // means saved-knowledge recall regressed; raising it locks in a real gain.
    expect(recallAt5).toBeGreaterThanOrEqual(0.9)
    expect(mrr).toBeGreaterThanOrEqual(0.9)

    // -- Exclusion rule 1: archived items drop out of default recall ----------
    const archivedFact = 'Wraithbourne throttles uploads at exactly 12 megabytes per second.'
    const archivedQuery = 'Wraithbourne throttles uploads megabytes per second'
    const archived = await library.saveItem({ preset: 'complete', capture: webCapture('What does Wraithbourne throttle?', archivedFact, 'https://example.org/wraithbourne') })
    await library.updateItem(archived.item.id, { status: 'archived' })
    const defaultRecallArchived = await library.recall(archivedQuery, { limit: 30 })
    expect(defaultRecallArchived.some((c) => c.itemId === archived.item.id)).toBe(false)
    const includeArchivedRecall = await library.recall(archivedQuery, { limit: 30, includeArchived: true })
    expect(includeArchivedRecall.some((c) => c.itemId === archived.item.id)).toBe(true)

    // -- Exclusion rule 2: trashed items never recall, even with includeArchived --
    const trashedFact = 'Silverlode caps concurrent downloads at 9 connections.'
    const trashedQuery = 'Silverlode caps concurrent downloads connections'
    const trashed = await library.saveItem({ preset: 'complete', capture: webCapture('What does Silverlode cap?', trashedFact, 'https://example.org/silverlode') })
    await library.deleteItem(trashed.item.id, false)
    const recallAfterTrash = await library.recall(trashedQuery, { limit: 30, includeArchived: true })
    expect(recallAfterTrash.some((c) => c.itemId === trashed.item.id)).toBe(false)

    // -- Exclusion rule 3: a rejected/failed draft never feeds recall ---------
    const failedFact = 'Thornwood assigns every build a random elephant codename.'
    const failedQuery = 'Thornwood assigns build elephant codename'
    const failed = await library.saveItem(
      { preset: 'complete', capture: proseCapture('What codename scheme does Thornwood use?', failedFact) },
      { answerStatus: 'failed_draft' }
    )
    const recallAfterFailedDraft = await library.recall(failedQuery, { limit: 30, includeArchived: true })
    expect(recallAfterFailedDraft.some((c) => c.itemId === failed.item.id)).toBe(false)

    // -- Exclusion rule 4: a pointer-only item has no offline excerpt to recall --
    const pointerFact = 'Emberfall stores its audit trail at /srv/emberfall/audit.log with 0600 permissions.'
    const pointerQuery = 'Emberfall stores audit trail permissions'
    const pointer = await library.saveItem({
      preset: 'local-pointers',
      capture: localCapture('Where does Emberfall keep its audit trail?', pointerFact, '/vault/emberfall.md'),
    })
    expect(pointer.item.evidence.every((e) => !e.retainExcerpt)).toBe(true)
    const recallForPointer = await library.recall(pointerQuery, { limit: 30 })
    expect(recallForPointer.some((c) => c.itemId === pointer.item.id)).toBe(false)
  })
})
