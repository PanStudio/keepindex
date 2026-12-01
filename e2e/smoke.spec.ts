import { test, expect } from '@playwright/test'
import { mockAllApis } from './helpers.js'

test.describe('smoke', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllApis(page)
    await page.goto('/')
    // Canonical browser storage initializes before React is imported. Wait for
    // that data boundary and the visible workspace to be ready before
    // sending global keyboard shortcuts.
    await expect(page.getByRole('heading', { name: 'KeepIndex' })).toBeVisible()
  })

  test('app boots into the unified omnibar', async ({ page }) => {
    await expect(page.getByPlaceholder('Ask anything... search web + vault')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'KeepIndex' })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Search your world/ })).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(0)
  })

  test('command palette opens with Ctrl+K', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await expect(page.getByPlaceholder('Type a command...')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByPlaceholder('Type a command...')).not.toBeVisible()
  })

  test('keyboard shortcut / focuses omnibar', async ({ page }) => {
    await page.getByRole('heading', { name: 'KeepIndex' }).click()
    await page.keyboard.press('/')
    await expect(page.getByPlaceholder('Ask anything... search web + vault')).toBeFocused()
  })

  test('collections panel opens with Ctrl+B', async ({ page }) => {
    await page.keyboard.press('Control+b')
    await expect(page.getByRole('heading', { name: 'Collections' })).toBeVisible()
  })

  test('settings panel opens', async ({ page }) => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: /KeepIndex settings/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /local-multimodal-model/ })).toBeAttached()
  })

  test('knowledge base panel opens', async ({ page }) => {
    await page.getByRole('button', { name: 'Knowledge vault' }).click()
    await expect(page.getByRole('heading', { name: /Knowledge resources/ })).toBeVisible()
  })

  test('theme toggle works', async ({ page }) => {
    const html = page.locator('html')
    const hadDark = (await html.getAttribute('class'))?.split(/\s+/).includes('dark') ?? false
    await page.getByRole('button', { name: hadDark ? 'Switch to light mode' : 'Switch to dark mode' }).click()
    const hasDarkAfter = (await html.getAttribute('class'))?.split(/\s+/).includes('dark') ?? false
    expect(hasDarkAfter).toBe(!hadDark)
  })
})

test.describe('omnibar overlays', () => {
  test('opening the Collections scope closes history suggestions so its options stay clickable', async ({ page }) => {
    await mockAllApis(page)
    await page.route('**/api/history*', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ history: [{ query: 'earlier question' }] }) })
    })
    await page.goto('/')
    const omnibar = page.getByPlaceholder('Ask anything... search web + vault')
    await expect(async () => {
      await omnibar.fill('')
      await omnibar.pressSequentially('earl')
      await expect(page.getByText('History matches')).toBeVisible({ timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Collections search scope' }).click()
    await expect(page.getByText('History matches')).toBeHidden()
    await page.getByRole('button', { name: 'Exclude saved', exact: false }).click({ timeout: 3_000 })
    await expect(page.getByRole('button', { name: 'Collections search scope' })).toContainText('No saved')
  })
})

test.describe('health explanations', () => {
  test('settings lists why the installation is degraded', async ({ page }) => {
    await mockAllApis(page)
    await page.route('**/api/health', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'degraded', healthScore: 82, llm: true, searxng: true, database: true,
          degradedReasons: [{ code: 'search-engines-degraded', message: 'Only 40% of web search engines answered; failing: google (access denied).' }],
          activeModel: 'local-reasoning-model', modelCount: 3,
          knowledge: { resources: 0, unavailable: 0, score: 100 },
          latencyMs: { llm: 12, searxng: 8 }, slots: { total: 4, idle: 4 }, timestamp: new Date().toISOString(),
        }),
      })
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('list', { name: 'Why health is degraded' })).toContainText('failing: google (access denied)')
  })
})
