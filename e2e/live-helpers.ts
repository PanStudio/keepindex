import { mkdirSync, appendFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

export const LIVE_URL = process.env.KEEPINDEX_LIVE_URL ?? ''
// Live runs see the operator's real sources, so their answers and screenshots
// stay in gitignored test output unless a reviewer chooses another directory.
export const SCREENSHOT_DIR = process.env.KEEPINDEX_LIVE_ARTIFACTS_DIR || 'test-results/live-journey'
export const LOG_PATH = `${SCREENSHOT_DIR}/log.ndjson`

mkdirSync(SCREENSHOT_DIR, { recursive: true })

/** Append one structured line for later assembly into the validation doc. */
export function log(entry: Record<string, unknown>): void {
  const sourceSummary = entry.sources as { web?: unknown[]; local?: unknown[]; saved?: unknown[] } | undefined
  const publicEntry = sourceSummary ? { ...entry, sources: { webCount: sourceSummary.web?.length ?? 0, localCount: sourceSummary.local?.length ?? 0, savedCount: sourceSummary.saved?.length ?? 0 } } : entry
  const sanitized = JSON.parse(JSON.stringify(publicEntry, (key, value) => {
    // Published validation must not copy unrelated private local excerpts.
    if (key === 'content' || key === 'filePath' || key === 'thinking' || key === 'reasoning') return undefined
    return value
  }))
  appendFileSync(LOG_PATH, JSON.stringify({ t: new Date().toISOString(), ...sanitized }) + '\n')
}

export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}.png`, fullPage: true })
}

/** Fill the omnibar (root hero or compact workspace rail) and submit. */
export async function ask(page: Page, query: string, key: string = 'Enter'): Promise<void> {
  const omnibar = page.getByPlaceholder('Ask anything... search web + vault').first()
  await omnibar.click()
  await omnibar.fill(query)
  await omnibar.press(key)
}

/**
 * Wait for an AI-mode answer to settle: either the metadata bar's word count
 * (success) or the "Answer withheld" label (rejected/no-evidence) appears.
 * The live model can take up to ~3 minutes.
 */
export async function waitForAnswerSettled(page: Page, timeoutMs = 240_000): Promise<'answered' | 'withheld'> {
  const words = page.getByText(/\d+ words/).first()
  const withheld = page.getByText('Answer withheld').first()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await words.isVisible().catch(() => false)) return 'answered'
    if (await withheld.isVisible().catch(() => false)) return 'withheld'
    await page.waitForTimeout(1000)
  }
  throw new Error(`Answer did not settle within ${timeoutMs}ms`)
}

export type DirectAskResult = {
  answer: string
  status: 'done' | 'withheld' | 'error' | 'incomplete'
  errorMessage?: string
  sources: { web: unknown[]; local: unknown[]; saved: unknown[] }
  quality?: unknown
  metrics?: unknown
  elapsedMs: number
}

/**
 * Calls POST /api/ask/stream directly (same body shape the UI sends) and
 * accumulates the SSE stream. Used for the five live queries and for parts
 * of the journey the brief allows verifying through the HTTP API.
 */
export async function askDirect(
  baseURL: string,
  body: Record<string, unknown>,
  timeoutMs = 240_000
): Promise<DirectAskResult> {
  const start = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${baseURL}/api/ask/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!res.ok || !res.body) throw new Error(`ask/stream failed: ${res.status}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let answer = ''
    let status: DirectAskResult['status'] = 'incomplete'
    let errorMessage: string | undefined
    const sources: DirectAskResult['sources'] = { web: [], local: [], saved: [] }
    let quality: unknown
    let metrics: unknown
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop() ?? ''
      for (const part of parts) {
        const line = part.split('\n').find((l) => l.startsWith('data: '))
        if (!line) continue
        let payload: { type?: string; data?: unknown }
        try {
          payload = JSON.parse(line.slice('data: '.length))
        } catch {
          continue
        }
        if (payload.type === 'delta') answer += (payload.data as string) ?? ''
        else if (payload.type === 'answer_replace') answer = (payload.data as string) ?? ''
        else if (payload.type === 'sources') {
          const d = (payload.data ?? {}) as { web?: unknown[]; local?: unknown[]; saved?: unknown[] }
          sources.web = d.web ?? []
          sources.local = d.local ?? []
          sources.saved = d.saved ?? []
        } else if (payload.type === 'quality') quality = payload.data
        else if (payload.type === 'metrics') metrics = payload.data
        else if (payload.type === 'done' && status !== 'error') status = (payload.data as { grounded?: boolean })?.grounded === false ? 'withheld' : 'done'
        else if (payload.type === 'error') {
          status = 'error'
          errorMessage = typeof payload.data === 'string' ? payload.data : JSON.stringify(payload.data)
        }
      }
    }
    return { answer, status, errorMessage, sources, quality, metrics, elapsedMs: Date.now() - start }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The dialog's inline status and the global toast both announce a save.
 * Select the dismissible toast so Playwright never resolves two live regions.
 */
export function savedToast(page: Page) {
  return page.getByRole('status')
    .filter({ has: page.getByRole('button', { name: 'Dismiss', exact: true }) })
    .filter({ hasText: /^Saved to Collections/ })
}

export function journeyAskBody(query: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    query,
    focus: null,
    target: 'all',
    semantic: false,
    journeyContext: '',
    requestId: `live-journey-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    library: 'include',
    collectionIds: [],
    ...extra,
  }
}
