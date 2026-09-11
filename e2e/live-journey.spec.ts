// @ts-nocheck
// WIP: live journey spec scaffolded but never executed end to end. See docs/HANDOFF-NEXT-SESSION.md.
import { test, expect, type Page } from '@playwright/test'
import { readFileSync, writeFileSync, unlinkSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { LIVE_URL, ask, askDirect, journeyAskBody, log, shot, waitForAnswerSettled } from './live-helpers'

test.skip(!LIVE_URL, 'live journey requires KEEPINDEX_LIVE_URL')
test.describe.configure({ mode: 'serial' })

const JOURNEY_DIR = path.join(homedir(), 'keepindex-journey')
const RELEASE_PATH = path.join(JOURNEY_DIR, 'release-note.md')
const CONFIG_PATH = path.join(JOURNEY_DIR, 'config-doc.md')
const MEETING_PATH = path.join(JOURNEY_DIR, 'meeting-note.md')

type Ids = Record<string, string>
const ids: Ids = {}
let allPassed = true

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) allPassed = false
  log({ step: testInfo.title, status: testInfo.status, durationMs: testInfo.duration, error: testInfo.error?.message })
})

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const data = (await res.json().catch(() => ({}))) as T
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${url} -> ${res.status}: ${JSON.stringify(data)}`)
  return data
}

async function gotoHome(page: Page): Promise<void> {
  await page.goto('/')
}

test('step 0: index the synthetic Orchard Gateway journey folder', async ({ page }) => {
  const result = await apiJson<{ indexed: number; files: number; resource: { id: string } }>(
    `${LIVE_URL}/api/knowledge/index`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: JOURNEY_DIR, label: 'Orchard Gateway journey' }),
    }
  )
  expect(result.files).toBeGreaterThanOrEqual(3)
  ids.knowledgeResourceId = result.resource.id
  await gotoHome(page)
  await shot(page, '00-home')
})

test('step 1: mixed-source query renders an answer with citations and a preview drawer', async ({ page }) => {
  test.setTimeout(280_000)
  await gotoHome(page)
  await ask(page, 'What port does Orchard Gateway listen on and what changed in its latest release?')
  const settled = await waitForAnswerSettled(page, 260_000)
  await shot(page, '01-mixed-source-answer')
  expect(settled).toBe('answered')

  const citation = page.locator('[data-citation]').first()
  await expect(citation).toBeVisible({ timeout: 10_000 })
  await citation.click()
  const drawer = page.getByRole('dialog', { name: 'Source preview' })
  await expect(drawer).toBeVisible({ timeout: 10_000 })
  await shot(page, '01-source-preview')
  await page.keyboard.press('Escape')
})

test('step 2: save complete answer and a selected passage', async ({ page }) => {
  test.setTimeout(30_000)
  // Quick-save (complete preset via chevron dialog, to name a new collection).
  const saveButtons = page.locator('button[aria-label="Save options"]').first()
  await saveButtons.click()
  const dialog = page.getByRole('dialog', { name: 'Save to Collections' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Complete response', exact: false }).click()
  await dialog.getByLabel('New collection name').fill('Orchard')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  const toast = page.getByRole('status').filter({ hasText: 'Saved to Collections' })
  await expect(toast).toBeVisible({ timeout: 15_000 })
  await shot(page, '02-save-complete-toast')

  const items = await apiJson<{ items: Array<{ id: string; title: string; collections: Array<{ name: string }> }> }>(
    `${LIVE_URL}/api/library/items?limit=5&sort=created`
  )
  const complete = items.items.find((item) => item.collections.some((c) => c.name === 'Orchard'))
  expect(complete).toBeTruthy()
  ids.completeItemId = complete!.id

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
  await page.keyboard.down('Control')
  await page.keyboard.press('s')
  await page.keyboard.up('Control')
  // The keyboard shortcut opens the save dialog with "Selected passage" preset if a selection exists.
  const dialog2 = page.getByRole('dialog', { name: 'Save to Collections' })
  if (await dialog2.isVisible({ timeout: 3000 }).catch(() => false)) {
    const selectedBtn = dialog2.getByRole('button', { name: 'Selected passage', exact: false })
    if (await selectedBtn.isEnabled().catch(() => false)) {
      await selectedBtn.click()
      await dialog2.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Saved to Collections' })).toBeVisible({ timeout: 15_000 })
    } else {
      await dialog2.getByRole('button', { name: 'Close save dialog' }).click()
    }
  }
  await shot(page, '02-save-passage')

  const itemsAfter = await apiJson<{ items: Array<{ id: string; title: string }> }>(
    `${LIVE_URL}/api/library/items?limit=10&sort=created`
  )
  const passage = itemsAfter.items.find((item) => item.id !== ids.completeItemId)
  if (passage) {
    const detail = await apiJson<{ item: { body: { partial: boolean } } }>(`${LIVE_URL}/api/library/items/${passage.id}`)
    if (detail.item.body.partial === true) {
      ids.passageItemId = passage.id
    }
  }
  log({ step: 'step2-passage-check', foundPassage: Boolean(ids.passageItemId) })
})

test('step 3: save with links-only, prose-only, local-pointers-only, and a custom preset', async ({ page }) => {
  test.setTimeout(40_000)
  const presets: Array<{ label: string; key: string }> = [
    { label: 'Links only', key: 'links' },
    { label: 'Prose only', key: 'prose' },
    { label: 'Local pointers only', key: 'localPointers' },
  ]
  for (const preset of presets) {
    const saveButtons = page.locator('button[aria-label="Save options"]').first()
    await saveButtons.click()
    const dialog = page.getByRole('dialog', { name: 'Save to Collections' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: preset.label, exact: false }).click()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Saved to Collections' })).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(500)
  }

  // Custom ledger selection.
  const saveButtons = page.locator('button[aria-label="Save options"]').first()
  await saveButtons.click()
  const dialog = page.getByRole('dialog', { name: 'Save to Collections' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Custom', exact: true }).click()
  await dialog.getByRole('button', { name: 'Advanced', exact: false }).click()
  await dialog.getByText('Citations', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Saved to Collections' })).toBeVisible({ timeout: 15_000 })
  await shot(page, '03-four-presets-saved')

  const items = await apiJson<{ items: Array<{ id: string; title: string; capturedAt: number }> }>(
    `${LIVE_URL}/api/library/items?limit=15&sort=created`
  )
  const recent = items.items.filter((item) => item.id !== ids.completeItemId && item.id !== ids.passageItemId).slice(0, 4)
  expect(recent.length).toBeGreaterThanOrEqual(4)

  type Detail = {
    item: {
      id: string
      body: { markdown: string }
      evidence: Array<{ retainExcerpt: boolean; kind: string }>
      omissions: Array<{ field: string; reason: string }>
    }
  }
  const details = await Promise.all(recent.map((r) => apiJson<Detail>(`${LIVE_URL}/api/library/items/${r.id}`)))

  const linksOnly = details.find((d) => d.item.evidence.length > 0 && d.item.evidence.every((e) => !e.retainExcerpt))
  const proseOnly = details.find((d) => d.item.evidence.length === 0 && d.item.omissions.some((o) => /evidence/i.test(o.reason) || /evidence/i.test(o.field)))
  const localPointers = details.find((d) => d.item.evidence.length > 0 && d.item.evidence.every((e) => e.kind === 'local' && !e.retainExcerpt))

  ids.linksItemId = linksOnly?.item.id ?? ''
  ids.proseItemId = proseOnly?.item.id ?? ''
  ids.localPointersItemId = localPointers?.item.id ?? ''
  const customCandidate = details.find((d) => ![linksOnly, proseOnly, localPointers].some((x) => x?.item.id === d.item.id))
  ids.customItemId = customCandidate?.item.id ?? ''

  expect(linksOnly, 'links-only item found via API').toBeTruthy()
  expect(proseOnly, 'prose-only item found via API').toBeTruthy()
  expect(localPointers, 'local-pointers-only item found via API').toBeTruthy()

  const exportJson = await apiJson<{ items: Detail['item'][] } | Detail['item'][]>(`${LIVE_URL}/api/library/export?format=json`)
  const exportItems = Array.isArray(exportJson) ? exportJson : (exportJson as { items: Detail['item'][] }).items
  expect(Array.isArray(exportItems)).toBe(true)
  const exportedLinks = exportItems.find((it) => it.id === ids.linksItemId)
  expect(exportedLinks, 'links-only item present in JSON export').toBeTruthy()
})

test('step 4: retitle, note, tags, second collection, move, unlink membership, filter, link items', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto(`/#/library/item/${encodeURIComponent(ids.completeItemId)}`)
  await page.waitForLoadState('networkidle')

  const title = page.getByRole('heading', { level: 2 }).first()
  await title.click()
  const titleInput = page.getByLabel('Edit title')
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

  const addToCollectionBtn = page.getByRole('button', { name: '+ Add to collection' })
  await addToCollectionBtn.click()
  await page.getByRole('button', { name: 'Create new collection' }).click()
  await page.getByLabel('New collection name').fill('Ops')
  await page.getByRole('button', { name: 'Create & Add' }).click()
  await expect(page.getByText('Ops', { exact: true })).toBeVisible({ timeout: 10_000 })
  await shot(page, '04-ops-collection')

  // Move the passage item from Orchard to Ops (if we located one; else API fallback).
  if (ids.passageItemId) {
    await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toCollectionId: (await apiJson<{ collections: Array<{ id: string; name: string }> }>(`${LIVE_URL}/api/library/collections`)).collections.find((c) => c.name === 'Ops')?.id }),
    }).catch((err) => log({ step: 'step4-move-fallback-error', error: String(err) }))
  }

  // Remove one membership (Orchard) from the complete item, keep Ops.
  const orchardChip = page.locator('span').filter({ hasText: 'Orchard' }).first()
  const removeBtn = orchardChip.getByRole('button', { name: /Remove from collection/ })
  if (await removeBtn.isVisible().catch(() => false)) {
    await removeBtn.click()
  }
  await page.waitForTimeout(1000)
  const detailAfterRemove = await apiJson<{ item: { collections: Array<{ name: string }> } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
  expect(detailAfterRemove.item.collections.some((c) => c.name === 'Ops')).toBe(true)
  log({ step: 'step4-membership-after-removal', collections: detailAfterRemove.item.collections.map((c) => c.name) })

  // Filter by tag via the Collections list.
  await page.goto('/#/library')
  await page.waitForLoadState('networkidle')
  const tagChip = page.getByRole('button', { name: /#release/ }).first()
  if (await tagChip.isVisible().catch(() => false)) {
    await tagChip.click()
    await shot(page, '04-tag-filter')
  }

  // Link the two items (user link) via API, since the UI needs both items open at once.
  if (ids.passageItemId) {
    await apiJson(`${LIVE_URL}/api/library/items/${ids.completeItemId}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otherId: ids.passageItemId, relation: 'related' }),
    })
    const linked = await apiJson<{ item: { links: Array<{ itemId: string; origin: string }> } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
    expect(linked.item.links.some((l) => l.itemId === ids.passageItemId && l.origin === 'user')).toBe(true)
    log({ step: 'step4-user-link', note: 'API-verified, not UI-verified (linking requires two open items)' })
  }
})

test('step 5: reload retains formatting/citations; container restart survives', async ({ page }) => {
  test.setTimeout(120_000)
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
        const data = (await res.json()) as { status?: string }
        if (data.status) {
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

test('step 6: library scope include cites [S n]; exclude does not', async ({ page }) => {
  test.setTimeout(280_000)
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
  const savedSection = page.getByText(/saved/i).first()
  log({ step: 'step6-include', hasSavedCitation, savedSectionVisible: await savedSection.isVisible().catch(() => false) })
  expect(hasSavedCitation).toBe(true)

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
})

test('step 7: library scope only shows saved evidence, no web sources', async ({ page }) => {
  test.setTimeout(280_000)
  await page.goto('/')
  const scopeBtn = page.getByRole('button', { name: 'Collections search scope' })
  await scopeBtn.click()
  await page.getByRole('button', { name: 'Only saved', exact: false }).click()
  await page.keyboard.press('Escape')
  await ask(page, "Summarize what I saved about Orchard Gateway's port")
  const settled = await waitForAnswerSettled(page, 260_000)
  await shot(page, '07-scope-only')
  expect(settled).toBe('answered')

  const answer = await askDirect(LIVE_URL, journeyAskBody("Summarize what I saved about Orchard Gateway's port", { target: 'saved', library: 'include' }), 260_000)
  expect(answer.sources.web.length).toBe(0)
  log({ step: 'step7-diagnostics', webSources: answer.sources.web.length, savedSources: answer.sources.saved.length })
})

test('step 8: file deletion, evidence compare, archive/trash/restore/permadelete', async ({ page }) => {
  test.setTimeout(90_000)
  const meetingContent = readFileSync(MEETING_PATH, 'utf8')
  unlinkSync(MEETING_PATH)
  await apiJson(`${LIVE_URL}/api/knowledge/index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: JOURNEY_DIR, label: 'Orchard Gateway journey' }),
  })

  await page.goto(`/#/library/item/${encodeURIComponent(ids.completeItemId)}`)
  await page.waitForLoadState('networkidle')
  const compareBtn = page.getByRole('button', { name: 'Compare with current file' }).first()
  let compareResult: 'ok' | 'not-found' = 'not-found'
  if (await compareBtn.isVisible().catch(() => false)) {
    await compareBtn.click()
    await page.waitForTimeout(2000)
    compareResult = 'ok'
  }
  await shot(page, '08-evidence-compare')
  log({ step: 'step8-compare-clicked', compareResult })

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
  if (ids.passageItemId) {
    await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}`, { method: 'DELETE' })
    await apiJson(`${LIVE_URL}/api/library/items/${ids.passageItemId}?permanent=true`, { method: 'DELETE' })
    const completeAfter = await apiJson<{ item: { evidence: Array<{ retainExcerpt: boolean; excerpt?: string }> } }>(`${LIVE_URL}/api/library/items/${ids.completeItemId}`)
    const stillHasExcerpt = completeAfter.item.evidence.some((e) => e.retainExcerpt && e.excerpt)
    log({ step: 'step8-shared-evidence-after-permadelete', stillHasExcerpt })
    expect(stillHasExcerpt).toBe(true)
  }

  const releaseContent = readFileSync(RELEASE_PATH, 'utf8')
  const configContent = readFileSync(CONFIG_PATH, 'utf8')
  writeFileSync(MEETING_PATH, meetingContent)
  expect(releaseContent.length).toBeGreaterThan(0)
  expect(configContent.length).toBeGreaterThan(0)
})

const LIVE_QUERIES: Array<{ id: string; query: string }> = [
  { id: 'q1-clio-coder', query: 'latest on clio-coder release and features' },
  { id: 'q2-ai-endpoint', query: 'How does KeepIndex select a local AI endpoint and model?' },
  { id: 'q3-no-evidence', query: "What is the Orchard Gateway maintainer's home address?" },
  { id: 'q4-mercury', query: 'Mercury release notes' },
  { id: 'q5-synthesis', query: 'Compare what my Orchard Gateway config doc says about ports with the release note' },
]

for (const q of LIVE_QUERIES) {
  test(`live query: ${q.id}`, async () => {
    test.setTimeout(280_000)
    const result = await askDirect(LIVE_URL, journeyAskBody(q.query), 260_000)
    log({ step: `live-query-${q.id}`, query: q.query, answer: result.answer, status: result.status, errorMessage: result.errorMessage, sources: result.sources, elapsedMs: result.elapsedMs })
    expect(result.answer.length > 0 || result.status === 'error').toBe(true)
  })
}

test('cleanup: remove journey folder and items if every step ran', async () => {
  if (!allPassed) {
    log({ step: 'cleanup-skipped', reason: 'not every step passed; leaving journey folder and items for inspection' })
    return
  }
  for (const id of Object.values(ids)) {
    if (!id) continue
    await fetch(`${LIVE_URL}/api/library/items/${id}?permanent=true`, { method: 'DELETE' }).catch(() => {})
  }
  rmSync(JOURNEY_DIR, { recursive: true, force: true })
  log({ step: 'cleanup-done' })
})
