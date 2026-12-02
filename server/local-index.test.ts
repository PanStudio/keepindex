import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rename, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createDatabaseService } from './database'
import { __test__ } from './index'
import {
  LocalIndexStore,
  boundedEditDistance,
  chunkText,
  editorLines,
  indexDirectory,
  refreshResource,
  tokenizeSearchTerms,
  type KnowledgeChunk,
} from './local-index'
import { testTmpRoot } from './test-tmp-root'

// The refresh walks real files, under a root KeepIndex accepts.
const TEST_ROOT_PARENT = testTmpRoot()

async function openStore() {
  const service = createDatabaseService({ path: ':memory:' })
  const db = await service.getHandle()
  return { service, store: new LocalIndexStore(db) }
}

function refresh(store: LocalIndexStore, root: string, options: Partial<Parameters<typeof refreshResource>[1]> = {}) {
  return refreshResource(store, {
    root,
    resourceId: 'resource-1',
    signal: new AbortController().signal,
    limits: { maxFiles: 1000, maxChunks: 100_000 },
    ...options,
  })
}

describe('LocalIndexStore incremental refresh', () => {
  let root: string

  beforeEach(async () => {
    await mkdir(TEST_ROOT_PARENT, { recursive: true })
    root = await mkdtemp(join(TEST_ROOT_PARENT, 'refresh-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('indexes, skips unchanged files, and applies create, edit, move, and delete', async () => {
    const { store } = await openStore()
    await writeFile(join(root, 'alpha.md'), '# Alpha\n\nThe kestrel retention policy keeps archives for 37 days.\n')
    await writeFile(join(root, 'beta.md'), '# Beta\n\nOrchard gateway listens on port 7431.\n')
    const first = await refresh(store, root)
    expect(first.changedFiles).toBe(2)
    expect(first.fileCount).toBe(2)
    expect(store.stats().indexedChunkCount).toBe(2)

    const second = await refresh(store, root)
    expect(second.changedFiles).toBe(0)
    expect(second.unchangedFiles).toBe(2)
    expect(second.fileCount).toBe(2)

    // Edit: new content replaces the old chunk; its id changes with the text.
    const before = store.chunksForFile(join(root, 'alpha.md'))
    await writeFile(join(root, 'alpha.md'), '# Alpha\n\nThe kestrel retention policy keeps archives for 45 days.\n')
    await utimes(join(root, 'alpha.md'), new Date(), new Date(Date.now() + 5000))
    // Create, move, and delete in the same refresh.
    await writeFile(join(root, 'gamma.md'), '# Gamma\n\nHeron onboarding requires a signed agreement.\n')
    await rename(join(root, 'beta.md'), join(root, 'beta-moved.md'))
    const third = await refresh(store, root)
    expect(third.removedFiles).toBe(1)
    const after = store.chunksForFile(join(root, 'alpha.md'))
    expect(after[0].content).toContain('45 days')
    expect(after[0].id).not.toBe(before[0].id)
    expect(store.chunksForFile(join(root, 'beta.md'))).toHaveLength(0)
    expect(store.chunksForFile(join(root, 'beta-moved.md'))).toHaveLength(1)
    expect(store.stats().indexedChunkCount).toBe(3)

    await unlink(join(root, 'gamma.md'))
    const fourth = await refresh(store, root)
    expect(fourth.removedFiles).toBe(1)
    expect(store.fileIsIndexed(join(root, 'gamma.md'))).toBe(false)
    // The FTS table follows deletions: no candidate may point at a removed row.
    expect(store.candidates({ optional: ['heron'], required: [], filter: {}, limit: 10 })).toHaveLength(0)
  })

  it('keeps committed batches and skips removal when a refresh is aborted', async () => {
    const { store } = await openStore()
    for (let index = 0; index < 30; index++) {
      await writeFile(join(root, `note-${String(index).padStart(2, '0')}.md`), `# Note ${index}\n\nunique token entry${index} here.\n`)
    }
    await refresh(store, root)
    expect(store.stats().indexedChunkCount).toBe(30)
    // Change every file, then abort after the first committed batch.
    for (let index = 0; index < 30; index++) {
      await writeFile(join(root, `note-${String(index).padStart(2, '0')}.md`), `# Note ${index}\n\nrevised token entry${index} there.\n`)
      await utimes(join(root, `note-${String(index).padStart(2, '0')}.md`), new Date(), new Date(Date.now() + 10_000))
    }
    const controller = new AbortController()
    await expect(refresh(store, root, {
      signal: controller.signal,
      batchFiles: 5,
      onProgress: (progress) => { if (progress.filesChanged >= 5) controller.abort() },
    })).rejects.toThrow()
    const revised = store.candidates({ optional: ['revised'], required: [], filter: {}, limit: 100 }).length
    expect(revised).toBeGreaterThanOrEqual(5)
    expect(revised).toBeLessThan(30)
    // Nothing was deleted by the interrupted walk.
    expect(store.stats().indexedChunkCount).toBe(30)
    const resumed = await refresh(store, root)
    expect(resumed.unchangedFiles).toBeGreaterThanOrEqual(5)
    expect(store.candidates({ optional: ['revised'], required: [], filter: {}, limit: 100 })).toHaveLength(30)
  })

  it('respects the chunk cap and reports it', async () => {
    const { store } = await openStore()
    for (let index = 0; index < 10; index++) await writeFile(join(root, `f${index}.md`), `file ${index} body text`)
    const result = await refresh(store, root, { limits: { maxFiles: 1000, maxChunks: 4 } })
    expect(result.capped).toBe(true)
    expect(store.stats().indexedChunkCount).toBe(4)
  })

  it('never follows symlinks, reads hidden files, or indexes credential-shaped names', async () => {
    const { store } = await openStore()
    const outside = await mkdtemp(join(TEST_ROOT_PARENT, 'outside-'))
    try {
      await writeFile(join(outside, 'secret-plan.md'), 'outside material that must stay private')
      await symlink(outside, join(root, 'linked-dir'))
      await symlink(join(outside, 'secret-plan.md'), join(root, 'linked.md'))
      await writeFile(join(root, '.hidden.md'), 'hidden')
      await writeFile(join(root, 'api-key.txt'), 'sk-live')
      await writeFile(join(root, 'visible.md'), 'visible note')
      const result = await refresh(store, root)
      expect(result.fileCount).toBe(1)
      expect(result.skippedSensitiveFiles).toBe(2)
      expect(store.candidates({ optional: ['outside', 'private'], required: [], filter: {}, limit: 10 })).toHaveLength(0)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('removes a root without touching the original files', async () => {
    const { store } = await openStore()
    await writeFile(join(root, 'keep.md'), 'original file content')
    await refresh(store, root)
    const removed = await store.removeUnderRoot(root, async () => undefined)
    expect(removed).toBe(1)
    expect(store.stats().chunkCount).toBe(0)
    expect(await Bun.file(join(root, 'keep.md')).text()).toBe('original file content')
  })
})

describe('LocalIndexStore candidates and backfill', () => {
  it('backfills legacy rows in resumable batches', async () => {
    const { service, store } = await openStore()
    const chunks = Array.from({ length: 25 }, (_, index) => ({
      id: `legacy-${index}`,
      filePath: `/home/user/vault/note-${index}.md`,
      fileName: `note-${index}.md`,
      content: `legacy passage ${index} about ${index % 2 ? 'heron' : 'kestrel'} policy`,
      startLine: 1,
      endLine: 1,
      metadata: { sourceKind: 'note' as const, extension: '.md', modifiedAt: 1_000 + index },
    }))
    await service.replaceKnowledgeSnapshot('/home/user/vault', chunks, [])
    store.invalidateStats()
    expect(store.stats().pendingChunkCount).toBe(25)
    expect(store.backfillBatch(10, () => ({ id: 'vault', obsidian: true }))).toBe(10)
    expect(store.stats().pendingChunkCount).toBe(15)
    while (store.backfillBatch(10, () => ({ id: 'vault', obsidian: true })) > 0) { /* drain */ }
    expect(store.stats().indexedChunkCount).toBe(25)
    expect(store.candidates({ optional: ['kestrel'], required: [], filter: { sourceKinds: ['note'] }, limit: 50 })).toHaveLength(13)
    expect(store.filterOnly({ before: 1_005 }, 50).map((chunk) => chunk.fileName).sort()).toEqual(
      ['note-0.md', 'note-1.md', 'note-2.md', 'note-3.md', 'note-4.md']
    )
  })

  it('requires anchor and phrase terms and honors exclusions', async () => {
    const { store } = await openStore()
    const metadata = { extension: '.md', sourceKind: 'note' as const, mimeType: 'text/markdown', extractor: 'text' as const, metadataOnly: false, aliases: [], tags: ['ops'], outgoingLinks: [], modifiedAt: 1 }
    store.writeFiles([
      { manifest: { filePath: '/home/u/a.md', resourceId: 'r', fileName: 'a.md', size: 1, modifiedAt: 1, contentHash: 'a', extractor: 'text', sourceKind: 'note', extension: '.md', indexedBytes: 1, status: 'indexed', error: null, chunkCount: 1 }, chunks: [{ content: 'lyra coder dependencies are pinned', startLine: 1, endLine: 1, metadata }] },
      { manifest: { filePath: '/home/u/b.md', resourceId: 'r', fileName: 'b.md', size: 1, modifiedAt: 1, contentHash: 'b', extractor: 'text', sourceKind: 'note', extension: '.md', indexedBytes: 1, status: 'indexed', error: null, chunkCount: 1 }, chunks: [{ content: 'generic coder dependencies drift', startLine: 1, endLine: 1, metadata }] },
    ])
    expect(store.candidates({ optional: ['coder', 'dependencies'], required: ['lyra'], filter: {}, limit: 10 }).map((chunk) => chunk.fileName)).toEqual(['a.md'])
    expect(store.candidates({ optional: ['coder'], required: [], excluded: ['lyra'], filter: {}, limit: 10 }).map((chunk) => chunk.fileName)).toEqual(['b.md'])
    expect(store.candidates({ optional: ['coder'], required: [], filter: { tags: ['ops'] }, limit: 10 })).toHaveLength(2)
    expect(store.candidates({ optional: ['coder'], required: [], filter: { tags: ['missing'] }, limit: 10 })).toHaveLength(0)
  })

  it('suggests a near vocabulary term only for unknown terms', async () => {
    const { store } = await openStore()
    const metadata = { extension: '.md', sourceKind: 'note' as const, mimeType: 'text/markdown', extractor: 'text' as const, metadataOnly: false, aliases: [], tags: [], outgoingLinks: [], modifiedAt: 1 }
    store.writeFiles([{ manifest: { filePath: '/home/u/r.md', resourceId: 'r', fileName: 'r.md', size: 1, modifiedAt: 1, contentHash: 'r', extractor: 'text', sourceKind: 'note', extension: '.md', indexedBytes: 1, status: 'indexed', error: null, chunkCount: 1 }, chunks: [{ content: 'retention retention policy', startLine: 1, endLine: 1, metadata }] }])
    expect(store.suggestTerm('retnetion')).toBe('retention')
    expect(store.suggestTerm('retention')).toBeNull()
    expect(store.suggestTerm('zzzzzzz')).toBeNull()
    expect(boundedEditDistance('kestrel', 'kestral', 1)).toBe(1)
    expect(boundedEditDistance('abc', 'xyz', 1)).toBe(2)
  })
})

describe('SQLite and memory backends rank identically on a shared corpus', () => {
  const corpus: KnowledgeChunk[] = [
    ['kestrel-policy.md', 'The approved Kestrel retention policy keeps audit archives for 37 days with mandatory encryption.'],
    ['kestrel-draft.md', 'Draft kestrel notes: retention was once 9 days and encryption optional. Superseded.'],
    ['orchard.md', 'Orchard gateway listens on port 7431 and rejects plaintext upgrades.'],
    ['heron.md', 'Heron onboarding checklist requires a signed data agreement before workspace access.'],
    ['basalt-3.2.1.md', 'Basalt 3.2.1 changelog: fixed the ledger replay deadlock and added checksum repair.'],
    ['basalt-3.1.0.md', 'Basalt 3.1.0 changelog: initial ledger replay implementation.'],
    ['misc.md', 'Unrelated notes about gardening, compost, and tomato varieties.'],
    ['policy-overview.md', 'Policy overview: retention, encryption, and access reviews across teams.'],
  ].map(([fileName, content], index) => ({
    id: `c${index}`,
    filePath: `/home/user/vault/${fileName}`,
    fileName,
    content,
    startLine: 1,
    endLine: 1,
    metadata: { sourceKind: 'note' as const, extension: '.md', modifiedAt: 1_700_000_000_000 + index },
  }))

  const queries = [
    'kestrel retention policy',
    'orchard gateway port',
    'basalt 3.2.1 changelog',
    'heron onboarding',
    'retention encryption',
    '"mandatory encryption"',
    'kestrel -draft',
    'tag:none kestrel',
  ]

  it('returns the same ordered results for every query', async () => {
    const { store } = await openStore()
    store.writeFiles(corpus.map((chunk) => ({
      manifest: { filePath: chunk.filePath, resourceId: 'r', fileName: chunk.fileName, size: 1, modifiedAt: 1, contentHash: chunk.id, extractor: 'text', sourceKind: 'note', extension: '.md', indexedBytes: 1, status: 'indexed', error: null, chunkCount: 1 },
      chunks: [{ content: chunk.content, startLine: 1, endLine: 1, metadata: { extension: '.md', sourceKind: 'note', mimeType: 'text/markdown', extractor: 'text', metadataOnly: false, aliases: [], tags: [], outgoingLinks: [], modifiedAt: chunk.metadata!.modifiedAt! } }],
    })))
    for (const query of queries) {
      __test__.setKnowledgeIndex(corpus.map((chunk) => ({ ...chunk })))
      const memory = __test__.searchKnowledge(query, 5).map((result) => result.fileName)
      __test__.useKnowledgeStore(store)
      const sqlite = __test__.searchKnowledge(query, 5).map((result) => result.fileName)
      expect({ query, results: sqlite }).toEqual({ query, results: memory })
    }
    __test__.setKnowledgeIndex([])
  })

  it('recovers a typo but never rewrites capitalized names or numbers', async () => {
    __test__.setKnowledgeIndex(corpus.map((chunk) => ({ ...chunk })))
    const corrected = __test__.searchKnowledge('kestrel retnetion', 3)
    expect(corrected[0]?.fileName).toBe('kestrel-policy.md')
    expect(__test__.getLocalRetrievalDiagnostics(corrected)?.correctedTerms).toEqual([{ from: 'retnetion', to: 'retention' }])
    const name = __test__.searchKnowledge('Kestrl retention', 3)
    expect(__test__.getLocalRetrievalDiagnostics(name)?.correctedTerms).toBeUndefined()
    const version = __test__.searchKnowledge('basalt 3.2.2 changelog', 3)
    expect(__test__.getLocalRetrievalDiagnostics(version)?.correctedTerms).toBeUndefined()
    __test__.setKnowledgeIndex([])
  })
})

describe('chunking and tokenization', () => {
  it('keeps versions as one token and preserves line coordinates', () => {
    expect(tokenizeSearchTerms('Upgrade to v1.3.10 now')).toEqual(['upgrade', 'to', '1_3_10', 'now'])
    const text = Array.from({ length: 60 }, (_, index) => `line ${index} ${'x'.repeat(40)}`).join('\n')
    const chunks = chunkText(text, 1100, 180, 'long.md')
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks[0].startLine).toBe(1)
    expect(chunks.at(-1)!.endLine).toBe(60)
  })

  it('indexDirectory still reports skip counters for tests and diagnostics', async () => {
    await mkdir(TEST_ROOT_PARENT, { recursive: true })
    const root = await mkdtemp(join(TEST_ROOT_PARENT, 'walk-'))
    try {
      await writeFile(join(root, 'ok.md'), 'hello world')
      await writeFile(join(root, 'recovery codes.md'), 'nope')
      const result = await indexDirectory(root)
      expect(result.fileCount).toBe(1)
      expect(result.skippedSensitiveFiles).toBe(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('editor line numbering', () => {
  it('does not count the empty line after a final newline', () => {
    expect(editorLines('a\nb\n')).toEqual(['a', 'b'])
    expect(editorLines('a\nb')).toEqual(['a', 'b'])
    expect(editorLines('a\rb\r')).toEqual(['a', 'b'])
    expect(editorLines('a\r\nb\r\n')).toEqual(['a', 'b'])
    expect(chunkText('a\rb\r').at(-1)?.endLine).toBe(editorLines('a\rb\r').length)
    expect(editorLines('a\n\n')).toEqual(['a', ''])
    expect(editorLines('')).toEqual([''])
  })

  it('ends the last chunk on the last line an editor shows', () => {
    const text = '# Heron\n\nHeron listens on port 8421.\nIt caches for 90 seconds.\n'
    const chunks = chunkText(text)
    expect(chunks.at(-1)!.endLine).toBe(4)
    expect(chunkText(text.slice(0, -1)).at(-1)).toEqual(chunks.at(-1)!)
    expect(chunkText('<p>Kept</p>\n<br>', 500, 0, 'a.html').at(-1)!.endLine).toBe(2)
    expect(chunkText('<p>Kept</p>\n<br>\n', 500, 0, 'a.html').at(-1)!.endLine).toBe(2)
  })

  it('keeps the same chunks and content when only the end coordinate changes', () => {
    const text = `${'a'.repeat(600)}\n${'b'.repeat(600)}\n`
    const chunks = chunkText(text, 1100, 180)
    expect(chunks.map((chunk) => chunk.content)).toEqual(['a'.repeat(600) + '\n' + 'b'.repeat(600), 'b'.repeat(600)])
    expect(chunks.map((chunk) => [chunk.startLine, chunk.endLine])).toEqual([[1, 2], [2, 2]])
  })
})

describe('chunkText boundaries at whitespace-only lines', () => {
  it('ends a chunk at a whitespace-only line in a non-HTML file once the target size is reached', () => {
    const text = `${'a'.repeat(950)}\n   \n${'b'.repeat(10)}\n`
    const chunks = chunkText(text, 900, 140, 'notes.md')
    expect(chunks[0]).toEqual({ content: 'a'.repeat(950), startLine: 1, endLine: 1 })
  })
})
