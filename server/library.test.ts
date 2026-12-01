import { describe, expect, it } from 'bun:test'
import { createDatabaseService } from './database'
import { createLibraryService, renderLibraryMarkdown } from './library'
import { SAVE_PRESETS, planSave, type SaveCapture, type SavePreset } from '../shared/library-policy'

function capture(overrides: Partial<SaveCapture> = {}): SaveCapture {
  return {
    question: 'What is the Kestrel retention policy?',
    mode: 'ai',
    requestId: 'req-1',
    answerMarkdown: 'Kestrel keeps audit archives for 37 days [1]. Encryption is mandatory [L1].\n\n| Field | Value |\n| --- | --- |\n| Days | 37 [1] |\n\n```ts\nconst days = matrix[3]\n```',
    answerStatus: 'accepted',
    sources: {
      web: [
        { title: 'Kestrel policy', url: 'https://example.org/kestrel?utm_source=x', snippet: 'Kestrel retention policy: audit archives are kept for 37 days.', evidenceKind: 'fetched', publishedDate: '2026-08-01' },
        { title: 'Unrelated blog', url: 'https://blog.example.com/post', snippet: 'Some unrelated retrieved text.' },
      ],
      local: [
        { filePath: '/home/user/vault/kestrel.md', fileName: 'kestrel.md', content: 'Encryption is mandatory for all Kestrel archives.', startLine: 3, endLine: 5, resourceLabel: 'vault' },
      ],
    },
    trail: { phases: [{ phase: 'web_retrieval', status: 'ok', durationMs: 812, elapsedMs: 900, detail: { rawCandidates: 40 } }] },
    runtime: { model: 'Gemma-4-26B-A4B-it-MTP-GGUF', connectionName: 'Lemonade', connectionScope: 'local', endToEndMs: 5790 },
    capturedAt: 1_789_000_000_000,
    ...overrides,
  }
}

async function openLibrary() {
  const service = createDatabaseService({ path: ':memory:' })
  const library = createLibraryService({ getDb: service.getHandle })
  return { service, library, db: await service.getHandle() }
}

describe('save policy', () => {
  it('complete keeps cited excerpts, links, pointers, the trail, and records uncited sources as metadata only', () => {
    const plan = planSave(capture(), 'complete')
    expect(plan.body.citationStyle).toBe('retained')
    expect(plan.evidence.map((item) => [item.label, item.role, item.retainExcerpt])).toEqual([
      ['1', 'cited', true],
      ['2', 'retrieved', false],
      ['L1', 'cited', true],
    ])
    expect(plan.evidence[1].excerpt).toBeUndefined()
    expect(plan.trail?.phases).toHaveLength(1)
    expect(plan.effects.join(' ')).toContain('Works offline with 2 saved excerpts')
  })

  it('prose only strips every citation marker but leaves code untouched', () => {
    const plan = planSave(capture(), 'prose')
    expect(plan.evidence).toHaveLength(0)
    const prose = plan.body.markdown.replace(/```[\s\S]*?```/g, '')
    expect(prose).not.toMatch(/\[(?:L|S)?\d+\]/)
    expect(plan.body.markdown).toContain('matrix[3]')
    expect(plan.body.citationStyle).toBe('stripped')
    expect(plan.effects.join(' ')).toContain('no evidence is retained')
  })

  it('links only saves no answer and no text', () => {
    const plan = planSave(capture(), 'links')
    expect(plan.body.markdown).toBe('')
    expect(plan.evidence.every((item) => item.sourceKind !== 'local' && !item.retainExcerpt && item.excerpt === undefined)).toBe(true)
  })

  it('local pointers only never copies file text', () => {
    const plan = planSave(capture(), 'local-pointers')
    expect(plan.evidence.map((item) => item.sourceKind)).toEqual(['local'])
    expect(plan.evidence[0].excerpt).toBeUndefined()
    expect(plan.effects.join(' ')).toContain('the file must still exist')
  })

  it('selection keeps only the provenance its own text cites and marks widened context', () => {
    const plan = planSave(capture({ selection: { markdown: 'Encryption is mandatory [L1].', text: 'Encryption is mandatory', partial: true, blockCount: 1 } }), 'selection')
    expect(plan.evidence.map((item) => item.label)).toEqual(['L1'])
    expect(plan.body.partial).toBe(true)
    expect(plan.effects.join(' ')).toContain('surrounding context may change its meaning')
  })

  it('custom combinations persist exactly what was chosen and remove dangling markers', () => {
    const plan = planSave(capture(), 'custom', { answer: 'full', citations: true, excerpts: 'none', links: false, localPointers: true, trail: false, runtime: false, snapshots: true })
    // Web evidence was excluded, so its [1] markers are removed; [L1] survives.
    expect(plan.body.markdown).toContain('[L1]')
    expect(plan.body.markdown).not.toContain('[1]')
    expect(plan.evidence.map((item) => item.label)).toEqual(['L1'])
    expect(plan.omissions.map((omission) => omission.field)).toContain('snapshots')
  })

  it('every preset produces a non-contradictory plan', () => {
    for (const preset of Object.keys(SAVE_PRESETS) as SavePreset[]) {
      const plan = planSave(capture({ selection: { markdown: 'Kestrel keeps audit archives for 37 days [1].', text: 'x', partial: false, blockCount: 1 } }), preset)
      const labels = new Set(plan.evidence.map((item) => item.label))
      for (const claim of plan.citations) for (const label of claim.labels) expect(labels.has(label)).toBe(true)
      if (!SAVE_PRESETS[preset as Exclude<SavePreset, 'custom'>].components.links) expect(plan.evidence.some((item) => item.sourceKind === 'web' && !item.retainExcerpt)).toBe(false)
    }
  })
})

describe('library persistence', () => {
  it('saves idempotently, dedupes identical content, and adds requested memberships', async () => {
    const { library } = await openLibrary()
    const collection = await library.createCollection({ name: 'Security' })
    const first = await library.saveItem({ clientRequestId: 'save-1', preset: 'complete', capture: capture(), collectionIds: [collection.id], tags: ['policy'] })
    expect(first.idempotent).toBe(false)
    const retry = await library.saveItem({ clientRequestId: 'save-1', preset: 'complete', capture: capture() })
    expect(retry.idempotent).toBe(true)
    expect(retry.item.id).toBe(first.item.id)
    const second = await library.createCollection({ name: 'Audit' })
    const again = await library.saveItem({ clientRequestId: 'save-2', preset: 'complete', capture: capture(), collectionIds: [second.id] })
    expect(again.duplicate).toBe(true)
    expect(again.item.id).toBe(first.item.id)
    expect(again.item.collections.map((entry) => entry.name).sort()).toEqual(['Audit', 'Security'])
    expect((await library.listItems()).total).toBe(1)
  })

  it('shares one observation across items and deletes it only when unreferenced', async () => {
    const { library, db } = await openLibrary()
    const a = await library.saveItem({ preset: 'evidence', capture: capture() })
    const b = await library.saveItem({ preset: 'evidence', capture: capture({ question: 'Different question about Kestrel archives?' }) })
    const shared = a.item.evidence.find((item) => item.label === '1')!
    expect(b.item.evidence.find((item) => item.label === '1')!.id).toBe(shared.id)
    expect(b.item.evidence.find((item) => item.label === '1')!.sharedWith).toBe(1)
    const removal = await library.deleteItem(a.item.id, true)
    expect(removal.evidenceShared).toBeGreaterThan(0)
    expect(await library.evidenceById(shared.id)).not.toBeNull()
    await library.deleteItem(b.item.id, true)
    const remaining = db.query?.('SELECT COUNT(*) AS count FROM library_evidence').get() as { count: number }
    expect(remaining.count).toBe(0)
  })

  it('a pointer-only save never exposes text retained by another item', async () => {
    const { library } = await openLibrary()
    await library.saveItem({ preset: 'evidence', capture: capture() })
    const pointer = await library.saveItem({ preset: 'local-pointers', capture: capture({ question: 'Where is the Kestrel note?' }) })
    expect(pointer.item.evidence).toHaveLength(1)
    expect(pointer.item.evidence[0].excerpt).toBeNull()
    const recalled = await library.recall('where kestrel note encryption mandatory')
    expect(recalled.some((candidate) => candidate.type === 'saved-excerpt' && candidate.savedIn.includes(pointer.item.id))).toBe(false)
  })

  it('rejects stale revisions and keeps memberships independent', async () => {
    const { library } = await openLibrary()
    const one = await library.createCollection({ name: 'One' })
    const two = await library.createCollection({ name: 'Two' })
    const saved = await library.saveItem({ preset: 'complete', capture: capture(), collectionIds: [one.id, two.id] })
    const updated = await library.updateItem(saved.item.id, { expectedRevision: saved.item.revision, title: 'Kestrel policy (renamed)', note: 'Confirmed with the audit team.' })
    await expect(library.updateItem(saved.item.id, { expectedRevision: saved.item.revision, title: 'stale tab' })).rejects.toThrow('changed in another tab')
    const unlinked = await library.setMembership(saved.item.id, one.id, false)
    expect(unlinked.collections.map((entry) => entry.name)).toEqual(['Two'])
    const moved = await library.moveItem(saved.item.id, two.id, one.id)
    expect(moved.collections.map((entry) => entry.name)).toEqual(['One'])
    await library.deleteCollection(one.id)
    expect((await library.getItem(saved.item.id))?.title).toBe(updated.title)
  })

  it('archive, trash, restore, and permanent delete have defined recall effects', async () => {
    const { library } = await openLibrary()
    const saved = await library.saveItem({ preset: 'complete', capture: capture() })
    expect((await library.recall('kestrel retention audit archives')).length).toBeGreaterThan(0)
    await library.updateItem(saved.item.id, { status: 'archived' })
    expect(await library.recall('kestrel retention audit archives')).toHaveLength(0)
    expect((await library.recall('kestrel retention audit archives', { includeArchived: true })).length).toBeGreaterThan(0)
    await library.updateItem(saved.item.id, { status: 'trashed' })
    expect((await library.listItems({ q: 'kestrel' })).total).toBe(0)
    await library.updateItem(saved.item.id, { status: 'active' })
    expect((await library.recall('kestrel retention audit archives')).length).toBeGreaterThan(0)
    await library.deleteItem(saved.item.id, true)
    expect(await library.getItem(saved.item.id)).toBeNull()
    expect(await library.recall('kestrel retention audit archives')).toHaveLength(0)
  })

  it('failed drafts are findable in the library but never recalled', async () => {
    const { library } = await openLibrary()
    await library.saveItem({ preset: 'prose', capture: capture({ answerMarkdown: 'An invented ecosystem architecture for lyra-coder.', question: 'latest on lyra-coder release' }) }, { answerStatus: 'failed_draft' })
    expect((await library.listItems({ q: 'lyra ecosystem' })).total).toBe(1)
    expect(await library.recall('lyra coder ecosystem architecture')).toHaveLength(0)
  })

  it('recall distinguishes excerpts, notes, and prior answers, and dedupes shared evidence', async () => {
    const { library } = await openLibrary()
    const one = await library.saveItem({ preset: 'complete', capture: capture() })
    await library.saveItem({ preset: 'complete', capture: capture({ question: 'Kestrel archive audit again', answerMarkdown: 'Archives last 37 days [1].' }) })
    await library.updateItem(one.item.id, { note: 'Kestrel retention confirmed by the audit lead.' })
    const candidates = await library.recall('kestrel retention audit archives')
    const excerpts = candidates.filter((candidate) => candidate.type === 'saved-excerpt' && candidate.url?.includes('example.org'))
    expect(excerpts).toHaveLength(1)
    expect(excerpts[0].savedIn.length).toBe(2)
    expect(candidates.some((candidate) => candidate.type === 'saved-note')).toBe(true)
    expect(candidates.filter((candidate) => candidate.type === 'saved-answer').every((candidate) => !/\[\d+\]/.test(candidate.text))).toBe(true)
    const scoped = await library.recall('kestrel retention audit archives', { collectionIds: ['no-such-collection'] })
    expect(scoped).toHaveLength(0)
  })

  it('edits create versions without detaching earlier citations', async () => {
    const { library } = await openLibrary()
    const saved = await library.saveItem({ preset: 'complete', capture: capture() })
    const edited = await library.addVersion(saved.item.id, { markdown: 'Kestrel keeps archives for 37 days [1]. Invented [9].' })
    expect(edited.body.version).toBe(2)
    expect(edited.body.markdown).toContain('[1]')
    expect(edited.body.markdown).not.toContain('[9]')
    const original = await library.getVersion(saved.item.id, 1)
    expect(original?.markdown).toContain('Encryption is mandatory [L1]')
    expect(original?.citationMap.L1).toBeDefined()
  })

  it('exports and imports a faithful round trip', async () => {
    const source = await openLibrary()
    const collection = await source.library.createCollection({ name: 'Kestrel' })
    const saved = await source.library.saveItem({ preset: 'complete', capture: capture(), collectionIds: [collection.id], tags: ['audit'], note: 'keep' })
    const exported = await source.library.exportItems()
    const markdown = renderLibraryMarkdown(exported.items)
    expect(markdown).toContain('Kestrel keeps audit archives for 37 days [1]')
    expect(markdown).toContain('https://example.org/kestrel')
    const target = await openLibrary()
    const payload = JSON.parse(JSON.stringify({ schema: 'keepindex-library', version: 1, exportedAt: new Date().toISOString(), collections: exported.collections, items: exported.items }))
    const first = await target.library.importExport(payload)
    expect(first.imported).toBe(1)
    const second = await target.library.importExport(payload)
    expect(second.skipped).toBe(1)
    const restored = await target.library.getItem(saved.item.id)
    expect(restored?.body.markdown).toBe(saved.item.body.markdown)
    expect(restored?.tags).toEqual(['audit'])
    expect(restored?.collections.map((entry) => entry.name)).toEqual(['Kestrel'])
    expect(restored?.evidence.filter((item) => item.excerpt).length).toBe(saved.item.evidence.filter((item) => item.excerpt).length)
    expect(restored?.citationMap['1']).toBeDefined()
  })

  it('omits private fields from exports when asked', async () => {
    const { library } = await openLibrary()
    await library.saveItem({ preset: 'complete', capture: capture(), note: 'private note' })
    const exported = await library.exportItems({ include: { notes: false, localPaths: false, excerpts: false } })
    expect(exported.items[0].note).toBe('')
    expect(exported.items[0].evidence.every((item) => item.excerpt === null)).toBe(true)
    expect(exported.items[0].evidence.find((item) => item.kind === 'local')?.filePath).toBe('…/vault/kestrel.md')
  })
})

describe('legacy migration', () => {
  const legacy = {
    id: 'legacy-1',
    query: 'How does KeepIndex pick a model?',
    answer: 'It uses the model advertised by the selected endpoint [1].',
    sources: [{ title: 'Docs', url: 'https://keepindex.ing/docs', snippet: 'Choose a model from the endpoint catalog.' }],
    localSources: [{ filePath: '/home/user/notes/models.md', fileName: 'models.md', content: 'Model notes', startLine: 1, endLine: 4 }],
    researchPlan: ['Which endpoint?'],
    mode: 'research',
    createdAt: 1_780_000_000_000,
  }

  it('converts server rows once and marks unrecorded fields unavailable', async () => {
    const service = createDatabaseService({ path: ':memory:' })
    const db = await service.getHandle()
    db.query?.(`INSERT INTO legacy_collections_v1 (id, query, answer, sources_json, local_sources_json, research_plan_json, mode, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(legacy.id, legacy.query, legacy.answer, JSON.stringify(legacy.sources), JSON.stringify(legacy.localSources), JSON.stringify(legacy.researchPlan), legacy.mode, legacy.createdAt)
    const library = createLibraryService({ getDb: service.getHandle })
    const item = await library.getItem('legacy-1')
    expect(item?.answerStatus).toBe('legacy')
    expect(item?.origin).toBe('legacy-server')
    expect(item?.kind).toBe('research')
    expect(item?.capturedAt).toBe(legacy.createdAt)
    expect(item?.evidence.map((evidence) => evidence.excerpt)).toEqual(['Choose a model from the endpoint catalog.', 'Model notes'])
    expect(item?.omissions.map((omission) => omission.field)).toContain('answer status')
    expect((item?.ledger.trail as { plan?: string[] }).plan).toEqual(['Which endpoint?'])
    // The original row is preserved for recovery.
    expect((db.query?.('SELECT COUNT(*) AS count FROM legacy_collections_v1').get() as { count: number }).count).toBe(1)
    // A second service instance does not duplicate the conversion.
    const again = createLibraryService({ getDb: service.getHandle })
    expect((await again.listItems()).total).toBe(1)
  })

  it('imports browser saves idempotently and keeps conflicting variants', async () => {
    const { library } = await openLibrary()
    expect(await library.importLegacy([legacy])).toMatchObject({ imported: 1 })
    expect(await library.importLegacy([legacy])).toMatchObject({ imported: 0, duplicate: 1 })
    const conflicting = { ...legacy, answer: 'A different answer saved in another browser [1].' }
    expect(await library.importLegacy([conflicting])).toMatchObject({ variant: 1 })
    expect((await library.listItems()).total).toBe(2)
    expect(await library.importLegacy([{ id: '', query: '', answer: 1 }])).toMatchObject({ invalid: 1 })
  })
})

describe('pagination at library scale', () => {
  it('pages 2,500 items without returning bodies and stays fast', async () => {
    const { library, db } = await openLibrary()
    const insert = db.query?.(`INSERT INTO library_items (id, kind, title, question, status, answer_status, components_json, captured_at, created_at, updated_at, current_version)
      VALUES (?, 'answer', ?, ?, 'active', 'accepted', '{}', ?, ?, ?, 1)`)
    const version = db.query?.(`INSERT INTO library_item_versions (item_id, version, body_markdown, body_kind, reason, created_at) VALUES (?, 1, ?, 'answer', 'capture', ?)`)
    db.exec('BEGIN')
    for (let index = 0; index < 2500; index++) {
      insert?.run(`item-${index}`, `Saved answer ${index}`, `question ${index}`, index, index, index)
      version?.run(`item-${index}`, `${'long body '.repeat(400)} ${index}`, index)
    }
    db.exec('COMMIT')
    // The first open rebuilds the derived recall index for rows inserted
    // directly; time that separately from steady-state pagination.
    const rebuildStartedAt = performance.now()
    await library.stats()
    const rebuildMs = performance.now() - rebuildStartedAt
    expect((await library.listItems({ q: 'long body 2499' })).items.length).toBeGreaterThan(0)
    const startedAt = performance.now()
    const first = await library.listItems({ limit: 50 })
    const second = await library.listItems({ limit: 50, cursor: first.nextCursor! })
    const elapsed = performance.now() - startedAt
    expect(first.total).toBe(2500)
    expect(first.items).toHaveLength(50)
    expect(second.items[0].id).not.toBe(first.items[0].id)
    expect(first.items[0].preview.length).toBeLessThanOrEqual(260)
    expect(elapsed).toBeLessThan(250)
    console.log(`[library-scale] 2500-item recall rebuild ${Math.round(rebuildMs)} ms; two 50-item pages ${Math.round(elapsed)} ms`)
  }, 20_000)
})
