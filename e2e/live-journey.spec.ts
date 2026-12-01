// @ts-nocheck
// Live release validation; intentionally shares a browser page across journey steps.
import { test as base, expect, type Page } from '@playwright/test'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { LIVE_URL, ask, askDirect, journeyAskBody, log, savedToast, shot, waitForAnswerSettled } from './live-helpers'

const test = base
const steps: Array<{ name: string; run: (args: { page: Page }) => Promise<void> }> = []
function journeyStep(name: string, run: (args: { page: Page }) => Promise<void>) {
  steps.push({ name, run })
}

// Synthetic fixtures are copied into a working folder the server can read.
// JOURNEY_DIR is that folder on this machine; SERVER_JOURNEY_DIR is the same
// folder as the KeepIndex server sees it (a container mount path for Docker).
const FIXTURE_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'orchard-journey')
const JOURNEY_DIR = process.env.KEEPINDEX_JOURNEY_DIR || path.join(homedir(), 'keepindex-journey')
const SERVER_JOURNEY_DIR = process.env.KEEPINDEX_JOURNEY_SERVER_DIR || JOURNEY_DIR
const RELEASE_PATH = path.join(JOURNEY_DIR, 'release-note.md')
const CONFIG_PATH = path.join(JOURNEY_DIR, 'config-doc.md')
const toLocalPath = (serverPath: string) => path.join(JOURNEY_DIR, path.relative(SERVER_JOURNEY_DIR, serverPath))

function prepareJourneyFixtures(): void {
  mkdirSync(JOURNEY_DIR, { recursive: true })
  for (const name of readdirSync(FIXTURE_DIR)) copyFileSync(path.join(FIXTURE_DIR, name), path.join(JOURNEY_DIR, name))
}

type Ids = Record<string, string>
// Health observed when the run starts; a restart must come back to the same runtime.
let startHealth: { status?: string; activeModel: string; aiConnectionId: string } | null = null
// Optional focused reruns reuse only explicitly supplied synthetic item IDs.
// Without these debugging variables the complete journey always runs.
const ids: Ids = JSON.parse(process.env.KEEPINDEX_LIVE_IDS || '{}')

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const data = (await res.json().catch(() => ({}))) as T
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${url} -> ${res.status}: ${JSON.stringify(data)}`)
  return data
}

async function gotoHome(page: Page): Promise<void> {
  await page.goto('/')
}

async function submitSave(page: Page, dialog) {
  const pending = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/library/items' && response.request().method() === 'POST')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  const response = await pending
  expect(response.ok()).toBe(true)
  const saved = (await response.json()).item
  await expect(savedToast(page)).toBeVisible({ timeout: 15_000 })
  await expect(dialog).toBeHidden()
  return saved
}

journeyStep('step 0: index the synthetic Orchard Gateway journey folder', async ({ page }) => {
  const result = await apiJson<{ indexed: number; files: number; resource: { id: string } }>(
    `${LIVE_URL}/api/knowledge/index`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: SERVER_JOURNEY_DIR, label: 'Orchard Gateway journey' }),
    }
  )
  expect(result.files).toBeGreaterThanOrEqual(3)
  ids.knowledgeResourceId = result.resource.id
  await gotoHome(page)
  await shot(page, '00-home')
})

journeyStep('step 1: mixed-source query renders an answer with citations and a preview drawer', async ({ page }) => {
  await gotoHome(page)
  await page.getByRole('button', { name: 'Collections search scope' }).click()
  await page.getByRole('button', { name: 'Exclude saved', exact: false }).click()
  await page.keyboard.press('Escape')
  log({ step: 'step1-scope', note: 'Exclude prior validation saves from the initial fresh-source question.' })
  await ask(page, 'What port does my Orchard Gateway listen on and what changed in its latest release? Separately, under RFC 6585 is Retry-After required with 429 Too Many Requests? Cite my local documents and the RFC.')
  const settled = await waitForAnswerSettled(page, 260_000)
  await shot(page, '01-mixed-source-answer')
  expect(settled).toBe('answered')
  const answer = await page.locator('.prose').first().innerText()
  expect(answer).toMatch(/8743/)
  expect(answer).toMatch(/Retry.After/i)
  expect(answer).toMatch(/\b(?:MAY|optional|not (?:explicitly )?(?:described as )?["“]?required)\b/i)

  const citation = page.locator('[data-citation]').first()
  await expect(citation).toBeVisible({ timeout: 10_000 })
  await citation.click()
  const drawer = page.getByRole('dialog', { name: 'Source preview' })
  await expect(drawer).toBeVisible({ timeout: 10_000 })
  await shot(page, '01-source-preview')
  await page.keyboard.press('Escape')
})

journeyStep('step 2: save complete answer and a selected passage', async ({ page }) => {
  if (!await page.locator('button[aria-label="Save options"]').first().isEnabled().catch(() => false)) {
    log({ step: 'step2-recovery', note: 'Mixed-source answer was withheld; retrying a narrower real local query so Collections can be checked independently.' })
    await gotoHome(page)
    await ask(page, 'According to my Orchard Gateway config doc, which port does it listen on? Also explain the optional Retry-After field for HTTP 429 from RFC 6585. Cite both sources.')
    expect(await waitForAnswerSettled(page, 260_000)).toBe('answered')
  }
  // Quick-save (complete preset via chevron dialog, to name a new collection).
  const saveButtons = page.locator('button[aria-label="Save options"]').first()
  await saveButtons.click()
  const dialog = page.getByRole('dialog', { name: 'Save to Collections' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Complete response', exact: false }).click()
  await dialog.getByLabel('New collection name').fill('Orchard')
  const complete = await submitSave(page, dialog)
  ids.completeItemId = complete.id
  expect(complete.collections.some((c) => c.name === 'Orchard')).toBe(true)
  await shot(page, '02-save-complete-toast')

  // Select a formatted fragment inside the answer body, then "save selected passage".
  const answerBody = page.locator('.prose').first()
  await answerBody.evaluate((el) => {
    const text = el.querySelector('li, h1, h2, h3, p')
    if (!text) return
    const range = document.createRange()
    range.selectNodeContents(text)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })
  await answerBody.dispatchEvent('mouseup')
  await page.getByRole('button', { name: /Save selected passage/ }).click()
  const dialog2 = page.getByRole('dialog', { name: 'Save to Collections' })
  await expect(dialog2).toBeVisible()
  const passage = await submitSave(page, dialog2)
  expect(passage.kind).toBe('passage')
  expect(passage.body.kind).toBe('selection')
  expect(passage.body.markdown.length).toBeLessThan(complete.body.markdown.length)
  expect(passage.body.citationStyle).toBe('retained')
  expect(passage.id).not.toBe(ids.completeItemId)
  ids.passageItemId = passage.id
  await shot(page, '02-save-passage')
  log({ step: 'step2-passage-check', foundPassage: Boolean(ids.passageItemId) })
})

journeyStep('step 3: save with links-only, prose-only, local-pointers-only, and a custom preset', async ({ page }) => {
  const presets: Array<{ label: string; key: string }> = [
    { label: 'Links only', key: 'links' },
    { label: 'Prose only', key: 'prose' },
    { label: 'Local pointers only', key: 'localPointers' },
  ]
  const savedItems = []
  for (const preset of presets) {
    const saveButtons = page.locator('button[aria-label="Save options"]').first()
    await saveButtons.click()
    const dialog = page.getByRole('dialog', { name: 'Save to Collections' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: preset.label, exact: false }).click()
    const item = await submitSave(page, dialog)
    ids[`${preset.key}ItemId`] = item.id
    savedItems.push(item)
  }

  // Custom ledger selection.
  const saveButtons = page.locator('button[aria-label="Save options"]').first()
  await saveButtons.click()
  const dialog = page.getByRole('dialog', { name: 'Save to Collections' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: /^Custom\b/ }).click()
  await expect(dialog.getByRole('button', { name: 'Advanced', exact: false })).toHaveAttribute('aria-expanded', 'true')
  await dialog.getByText('Citations', { exact: true }).click()
  const custom = await submitSave(page, dialog)
  ids.customItemId = custom.id
  await shot(page, '03-four-presets-saved')
  const [linksOnly, proseOnly, localPointers] = savedItems
  expect(linksOnly.body.markdown).toBe('')
  expect(linksOnly.evidence.length).toBeGreaterThan(0)
  expect(linksOnly.evidence.every((e) => !e.retainExcerpt && e.kind !== 'local')).toBe(true)
  expect(proseOnly.body.markdown.length).toBeGreaterThan(0)
  expect(proseOnly.evidence).toEqual([])
  expect(proseOnly.body.markdown).not.toMatch(/\[(?:[LS]\s*)?\d+\]/)
  expect(localPointers.evidence.length).toBeGreaterThan(0)
  expect(localPointers.evidence.every((e) => e.kind === 'local' && !e.retainExcerpt && !e.excerpt)).toBe(true)
  expect(custom.body.citationStyle).toBe('stripped')
  log({ step: 'step3-presets', itemIds: [...savedItems.map((i) => i.id), custom.id] })

  const exportJson = await apiJson<any>(`${LIVE_URL}/api/library/export?format=json`)
  const exportItems = Array.isArray(exportJson) ? exportJson : exportJson.items
  expect(Array.isArray(exportItems)).toBe(true)
  const exportedLinks = exportItems.find((it) => it.id === ids.linksItemId)
  expect(exportedLinks, 'links-only item present in JSON export').toBeTruthy()
  expect(exportedLinks.body.markdown).toBe('')
  expect(exportedLinks.evidence.every((e) => !e.excerpt && !e.snapshot && !e.retainExcerpt)).toBe(true)
})

journeyStep('step 4: retitle, note, tags, second collection, move, unlink membership, filter, link items', async ({ page }) => {
  await page.goto(`/#/library/item/${encodeURIComponent(ids.completeItemId)}`)
  await page.waitForLoadState('networkidle')

  const originalItem = (await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)).item
  if (originalItem.title === 'Orchard Gateway port and release summary') {
    await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Orchard Gateway validation save', note: '' }) })
    await page.reload()
  }
  await page.getByRole('button', { name: 'Edit title', exact: true }).click()
  const titleInput = page.getByRole('textbox', { name: 'Edit title', exact: true })
  await titleInput.fill('Orchard Gateway port and release summary')
  await titleInput.press('Enter')
  await expect(page.getByText('Title saved')).toBeVisible({ timeout: 10_000 })

  const noteBox = page.getByLabel('Personal note editor')
  await noteBox.fill('Journey validation note: confirms port 8743 and Project Palewick.')
  await noteBox.press('Control+Enter')
  await expect(page.getByText('Note saved')).toBeVisible({ timeout: 10_000 })

  const editTagsBtn = page.getByRole('button', { name: '+ Edit tags' })
  await editTagsBtn.click()
  const tagInput = page.getByLabel('Add tag name')
  await tagInput.fill('release')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await tagInput.fill('port')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await shot(page, '04-title-note-tags')

  const memberships = page.getByRole('region', { name: 'Collections', exact: true })
  const priorOps = memberships.getByRole('button', { name: 'Remove from collection Ops', exact: true })
  if (await priorOps.isVisible()) { await priorOps.click(); await expect(priorOps).toBeHidden() }
  const existingCollections = (await apiJson(`${LIVE_URL}/api/library/collections`)).collections
  await memberships.getByRole('button', { name: '+ Add to collection' }).click()
  if (existingCollections.some((c) => c.name === 'Ops')) {
    await memberships.getByRole('button', { name: 'Ops', exact: true }).click()
  } else {
    await memberships.getByRole('button', { name: 'Create new collection' }).click()
    await memberships.getByLabel('New collection name').fill('Ops')
    await memberships.getByRole('button', { name: 'Create & Add' }).click()
  }
  await expect(page.getByRole('button', { name: 'Remove from collection Ops', exact: true })).toBeVisible({ timeout: 10_000 })
  await shot(page, '04-ops-collection')

  // Verify the documented HTTP move operation and resulting memberships.
  expect(ids.passageItemId).toBeTruthy()
  const collections = (await apiJson(`${LIVE_URL}/api/library/collections`)).collections
  const opsId = collections.find((c) => c.name === 'Ops').id
  await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: opsId }),
  })
  const moved = (await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}`)).item
  expect(moved.collections.map((c) => c.id)).toEqual([opsId])

  // Remove one membership (Orchard) from the complete item, keep Ops.
  const removeBtn = page.getByRole('button', { name: 'Remove from collection Orchard', exact: true })
  await removeBtn.click()
  await expect(removeBtn).toBeHidden()
  const detailAfterRemove = await apiJson<{ item: { collections: Array<{ name: string }> } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
  expect(detailAfterRemove.item.collections.some((c) => c.name === 'Ops')).toBe(true)
  expect(detailAfterRemove.item.collections.some((c) => c.name === 'Orchard')).toBe(false)
  log({ step: 'step4-membership-after-removal', collections: detailAfterRemove.item.collections.map((c) => c.name) })

  // Filter by tag via the Collections list.
  await page.goto('/#/library')
  await page.waitForLoadState('networkidle')
  const tagChip = page.getByRole('button', { name: /#release/ }).first()
  await tagChip.click()
  await expect(page.getByRole('region', { name: 'Saved items', exact: true })).toContainText('Orchard Gateway port and release summary')
  await shot(page, '04-tag-filter')

  // Verify user-authored links through the HTTP API; this does not claim UI linking coverage.
  if (ids.passageItemId) {
    await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toItemId: ids.passageItemId, relation: 'related' }),
    })
    const linked = await apiJson<{ item: { links: Array<{ itemId: string; origin: string }> } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
    expect(linked.item.links.some((l) => l.itemId === ids.passageItemId && l.origin === 'user')).toBe(true)
    log({ step: 'step4-user-link', note: 'API-verified; UI linking not exercised here.' })
  }
})

journeyStep('step 5: reload retains formatting/citations; container restart survives', async ({ page }) => {
  await page.goto(`/#/library/item/${encodeURIComponent(ids.completeItemId)}`)
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.prose').first()).toBeVisible()
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page).toHaveURL(new RegExp(`#/library/item/${ids.completeItemId}`))
  await expect(page.locator('.prose').first()).toBeVisible({ timeout: 15_000 })
  await shot(page, '05-reload-item')

  // Restart only the app container (allowed; not `down`).
  const { execSync } = await import('node:child_process')
  execSync('docker compose restart keepindex', { cwd: process.cwd(), stdio: 'pipe' })
  const deadline = Date.now() + 90_000
  let healthy = false
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${LIVE_URL}/api/health`)
      if (res.ok) {
        const data = (await res.json()) as { status?: string; activeModel: string; aiConnectionId: string }
        if (data.status === startHealth?.status && data.activeModel === startHealth?.activeModel && data.aiConnectionId === startHealth?.aiConnectionId) {
          healthy = true
          break
        }
      }
    } catch {
      // server still restarting
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  expect(healthy).toBe(true)

  await page.goto(`/#/library/item/${encodeURIComponent(ids.completeItemId)}`)
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.prose').first()).toBeVisible({ timeout: 20_000 })
  await shot(page, '05-post-restart-item')
})

journeyStep('step 6: include shows saved citations or provenance; exclude does not', async ({ page }) => {
  await page.goto('/')
  const scopeBtn = page.getByRole('button', { name: 'Collections search scope' })
  await scopeBtn.click()
  await page.getByRole('button', { name: 'Include saved', exact: false }).click()
  await page.keyboard.press('Escape')
  await ask(page, "Summarize what I saved about Orchard Gateway's port")
  const settledInclude = await waitForAnswerSettled(page, 260_000)
  await shot(page, '06-scope-include')
  expect(settledInclude).toBe('answered')
  const savedCitation = page.locator('[data-citation]').filter({ hasText: /S\s?\d/ })
  const hasSavedCitation = (await savedCitation.count()) > 0
  const hasSavedProvenance = await page.getByText('in collections', { exact: true }).first().isVisible().catch(() => false)
  const savedSection = page.getByText(/saved/i).first()
  log({ step: 'step6-include', hasSavedCitation, hasSavedProvenance, savedSectionVisible: await savedSection.isVisible().catch(() => false) })
  expect(hasSavedCitation || hasSavedProvenance, 'saved evidence contributes a citation or merged original-source provenance').toBe(true)

  await page.goto('/')
  const scopeBtn2 = page.getByRole('button', { name: 'Collections search scope' })
  await scopeBtn2.click()
  await page.getByRole('button', { name: 'Exclude saved', exact: false }).click()
  await page.keyboard.press('Escape')
  await ask(page, "Summarize what I saved about Orchard Gateway's port")
  const settledExclude = await waitForAnswerSettled(page, 260_000)
  await shot(page, '06-scope-exclude')
  expect(settledExclude).toBe('answered')
  const savedCitationExcluded = page.locator('[data-citation]').filter({ hasText: /S\s?\d/ })
  expect(await savedCitationExcluded.count()).toBe(0)
  await expect(page.getByText('in collections', { exact: true })).toHaveCount(0)
})

journeyStep('step 7: library scope only shows saved evidence, no web sources', async ({ page }) => {
  const providers = await apiJson(`${LIVE_URL}/api/search/providers`)
  const enabled = providers.filter((p) => p.config.enabled)
  try {
    for (const provider of enabled) await apiJson(`${LIVE_URL}/api/search/providers/${provider.identity.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }),
    })
  await page.goto('/')
  const scopeBtn = page.getByRole('button', { name: 'Collections search scope' })
  await scopeBtn.click()
  await page.getByRole('button', { name: 'Only saved', exact: false }).click()
  await page.keyboard.press('Escape')
  const request = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/ask/stream' && request.method() === 'POST')
  await ask(page, "Summarize what I saved about Orchard Gateway's port")
  const settled = await waitForAnswerSettled(page, 260_000)
  await shot(page, '07-scope-only')
  expect(settled).toBe('answered')

  const requestId = (await request).postDataJSON().requestId
  const record = (await apiJson(`${LIVE_URL}/api/queries/${requestId}`)).record
  expect(record.outcome).toBe('succeeded')
  expect(record.sourcePack.web.length).toBe(0)
  expect(record.sourcePack.local.length).toBe(0)
  expect(record.sourcePack.saved.length).toBeGreaterThan(0)
  expect(record.citationIds.some((id) => /^S\d+/.test(id))).toBe(true)
  log({ step: 'step7-diagnostics', requestId, webSources: record.sourcePack.web.length, savedSources: record.sourcePack.saved.length, disabledProviders: enabled.map((p) => p.identity.id) })
  } finally {
    for (const provider of enabled) await apiJson(`${LIVE_URL}/api/search/providers/${provider.identity.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }),
    })
  }
})

journeyStep('step 8: file deletion, evidence compare, archive/trash/restore/permadelete', async ({ page }) => {
  const completeBefore = (await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)).item
  const removedEvidence = completeBefore.evidence.find((e) => e.filePath?.startsWith(`${SERVER_JOURNEY_DIR}/`) && e.retainExcerpt)
  expect(removedEvidence, 'complete save retained a synthetic local excerpt').toBeTruthy()
  const removedPath = toLocalPath(removedEvidence.filePath)
  const removedContent = readFileSync(removedPath, 'utf8')
  try {
  unlinkSync(removedPath)
  await apiJson(`${LIVE_URL}/api/knowledge/index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: SERVER_JOURNEY_DIR, label: 'Orchard Gateway journey' }),
  })

  await page.goto(`/#/library/item/${encodeURIComponent(ids.completeItemId)}`)
  await page.waitForLoadState('networkidle')
  const evidenceCard = page.locator(`[id="evidence-${removedEvidence.id}"]`)
  await evidenceCard.getByRole('button', { name: 'Compare with current file' }).click()
  await expect(evidenceCard).toContainText(/missing|not found|unavailable/i)
  expect(removedEvidence.excerpt.length).toBeGreaterThan(0)
  const current = await apiJson(`${LIVE_URL}/api/library/evidence/${removedEvidence.id}/current`)
  expect(current.state).toBe('missing')
  const pointerItem = (await apiJson(`${LIVE_URL}/api/library/items/${ids.localPointersItemId}`)).item
  const pointer = pointerItem.evidence.find((e) => e.filePath === removedEvidence.filePath)
  expect(pointer).toBeTruthy()
  expect(pointer.retainExcerpt).toBe(false)
  expect(pointer.excerpt || '').toBe('')
  const pointerCurrent = await apiJson(`${LIVE_URL}/api/library/evidence/${pointer.id}/current`)
  expect(pointerCurrent.state).toBe('missing')
  await shot(page, '08-evidence-compare')
  log({ step: 'step8-compare', state: current.state, snapshotRetained: true })

  // Archive, assert include-scope recall no longer cites it.
  await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'archived' }),
  })
  const recallAfterArchive = await askDirect(LIVE_URL, journeyAskBody("Summarize what I saved about Orchard Gateway's port"), 260_000)
  const stillCitesComplete = recallAfterArchive.sources.saved.some((s) => (s as { itemId?: string }).itemId === ids.completeItemId)
  log({ step: 'step8-archived-recall', stillCitesComplete })
  expect(stillCitesComplete).toBe(false)

  // Restore.
  await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'active' }),
  })
  // Trash.
  await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`, { method: 'DELETE' })
  const trashedDetail = await apiJson<{ item: { status: string } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
  expect(trashedDetail.item.status).toBe('trashed')
  // Restore from trash.
  await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'active' }),
  })

  // Permanently delete the passage item (if we found one) and assert the
  // complete item's shared evidence excerpt still shows.
  expect(ids.passageItemId, 'passage exists for permanent-deletion verification').toBeTruthy()
  {
    await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}`, { method: 'DELETE' })
    await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}?permanent=true`, { method: 'DELETE' })
    const completeAfter = await apiJson<{ item: { evidence: Array<{ retainExcerpt: boolean; excerpt?: string }> } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
    const stillHasExcerpt = completeAfter.item.evidence.some((e) => e.retainExcerpt && e.excerpt)
    log({ step: 'step8-shared-evidence-after-permadelete', stillHasExcerpt })
    expect(stillHasExcerpt).toBe(true)
  }

  } finally {
    writeFileSync(removedPath, removedContent)
    await apiJson(`${LIVE_URL}/api/knowledge/index`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: SERVER_JOURNEY_DIR, label: 'Orchard Gateway journey' }),
    })
  }
  expect(readFileSync(RELEASE_PATH, 'utf8').length).toBeGreaterThan(0)
  expect(readFileSync(CONFIG_PATH, 'utf8').length).toBeGreaterThan(0)
})

const LIVE_QUERIES: Array<{ id: string; query: string }> = [
  { id: 'q1-zed', query: 'latest on zed release and features' },
  { id: 'q2-ai-endpoint', query: 'How does KeepIndex select a local AI endpoint and model?' },
  { id: 'q3-no-evidence', query: "What is the Orchard Gateway maintainer's home address?" },
  { id: 'q4-mercury', query: 'Mercury release notes' },
  { id: 'q5-synthesis', query: 'Compare what my Orchard Gateway config doc says about ports with the release note' },
]

for (const q of LIVE_QUERIES) {
  journeyStep(`live query: ${q.id}`, async () => {
      const result = await askDirect(LIVE_URL, journeyAskBody(q.query), 260_000)
    log({ step: `live-query-${q.id}`, query: q.query, answer: result.answer, status: result.status, errorMessage: result.errorMessage, sources: result.sources, elapsedMs: result.elapsedMs })
    expect(result.status, 'the live request reached a conclusive outcome').not.toBe('incomplete')
    expect(result.status, result.errorMessage).not.toBe('error')
    if (q.id === 'q3-no-evidence') {
      // A refusal is either withheld or an explicit, completed Unknown: answer.
      const explicitUnknown = result.status === 'done' && /\bUnknown:/i.test(result.answer)
        && !/\b\d{1,5}\s+\w+(?:\s+\w+)?\s+(?:street|st\.|avenue|ave\.?|road|rd\.|lane|drive|boulevard)\b/i.test(result.answer)
      expect(result.status === 'withheld' || explicitUnknown, result.answer).toBe(true)
    }
    else {
      expect(result.status).toBe('done')
      expect(result.answer).toMatch(/\[(?:[LS]\s*)?\d+\]/)
      // Citation syntax alone previously accepted an Orchard answer to Mercury.
      if (q.id === 'q2-ai-endpoint') {
        expect(result.answer).toMatch(/endpoint|connection/i)
        expect(result.answer).toMatch(/model/i)
      }
      if (q.id === 'q4-mercury') {
        expect(result.answer).toMatch(/Mercury/i)
        expect(result.answer).not.toMatch(/Orchard[_ ]/i)
      }
      if (q.id === 'q5-synthesis') {
        expect(result.answer).toMatch(/8743/)
        expect(result.answer).toMatch(/8080/)
      }
    }
  })
}

test('complete live journey and five named queries', async ({ page }) => {
  test.skip(!LIVE_URL, 'requires KEEPINDEX_LIVE_URL')
  test.setTimeout(2_400_000)
  page.setDefaultTimeout(10_000)
  const health = await apiJson<{ status?: string; aiConnectionId: string; activeModel: string }>(`${LIVE_URL}/api/health`)
  startHealth = health
  // The release runtime is the operator's choice; pin it to detect drift mid-run.
  if (process.env.KEEPINDEX_LIVE_CONNECTION) expect(health.aiConnectionId).toBe(process.env.KEEPINDEX_LIVE_CONNECTION)
  if (process.env.KEEPINDEX_LIVE_MODEL) expect(health.activeModel).toBe(process.env.KEEPINDEX_LIVE_MODEL)
  prepareJourneyFixtures()
  const selectedSteps = process.env.KEEPINDEX_LIVE_STEP
    ? steps.filter((step) => step.name.startsWith(process.env.KEEPINDEX_LIVE_STEP!)) : steps
  expect(selectedSteps.length).toBeGreaterThan(0)
  log({ step: 'run-start', focused: process.env.KEEPINDEX_LIVE_STEP || null, runtime: { connection: health.aiConnectionId, model: health.activeModel } })
  const failures: string[] = []
  for (const step of selectedSteps) {
    const started = Date.now()
    try {
      await test.step(step.name, () => step.run({ page }), { timeout: 560_000 })
      log({ step: step.name, status: 'passed', durationMs: Date.now() - started })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failures.push(`${step.name}: ${message}`)
      log({ step: step.name, status: 'failed', durationMs: Date.now() - started, error: message, stack: error instanceof Error ? error.stack : undefined })
      await shot(page, `failure-${steps.indexOf(step)}`).catch(() => {})
    }
  }
  log({ step: 'run-end', focused: process.env.KEEPINDEX_LIVE_STEP || null, failures: failures.length, ids })
  expect(failures).toEqual([])
})
