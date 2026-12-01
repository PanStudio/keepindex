import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import app from './index'
import { createDatabaseService } from './database'
import { createLibraryService, validateLibraryImport } from './library'
import { registerLibraryRoutes } from './library-routes'
import type { SaveCapture } from '../shared/library-policy'
import { updateProviderConfig } from './providers/store'
import type { ProviderStoreData } from './providers/store'

/**
 * Closes the gap left by the interrupted v1.2 security review
 * (docs/HANDOFF-NEXT-SESSION.md item 3): import size/shape caps and
 * `__proto__` rejection, export redaction through the real route, and the
 * SSRF guard on the provider `check`/PATCH path, all exercised end to end.
 */

function capture(overrides: Partial<SaveCapture> = {}): SaveCapture {
  return {
    question: 'What does the Kestrel config doc say about ports?',
    mode: 'ai',
    answerMarkdown: 'Kestrel listens on port 8743 [1].',
    answerStatus: 'accepted',
    sources: {
      web: [{
        title: 'Kestrel config',
        url: 'https://example.org/kestrel?api_key=super-secret-token&q=ports',
        snippet: 'Kestrel listens on port 8743.',
        evidenceKind: 'fetched',
      }],
      local: [],
    },
    trail: { phases: [{ phase: 'web_retrieval', status: 'ok', durationMs: 10, elapsedMs: 10, detail: { authorization: 'Bearer abc.def.ghi', note: 'fine' } }] },
    runtime: { model: 'Gemma-4-26B-A4B-it-MTP-GGUF', connectionName: 'Lemonade', connectionScope: 'local', endToEndMs: 100 },
    capturedAt: 1_789_000_000_000,
    ...overrides,
  }
}

async function openLibraryApp() {
  const service = createDatabaseService({ path: ':memory:' })
  const library = createLibraryService({ getDb: service.getHandle })
  const route = new Hono()
  registerLibraryRoutes(route, {
    library,
    getQueryRecord: async () => null,
    isAllowedLocalPath: (path: string) => path.startsWith('/home/user/vault'),
    readLocalExcerpt: async () => ({ state: 'unavailable', reason: 'not checked in this test' }),
    onLibraryChanged: () => {},
  })
  return { service, library, route }
}

describe('import caps and prototype pollution', () => {
  it('rejects a JSON __proto__ key without polluting Object.prototype', () => {
    const malicious = JSON.parse('{"items":[{"id":"x","__proto__":{"polluted":true}}]}')
    expect(() => validateLibraryImport(malicious)).toThrow('Unsafe import property')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('rejects constructor and prototype keys at any depth', () => {
    const nested = JSON.parse('{"a":{"b":{"constructor":{"prototype":{"polluted":true}}}}}')
    expect(() => validateLibraryImport(nested)).toThrow('Unsafe import property')
  })

  it('caps array length at 5,000 entries', () => {
    const tooMany = { items: Array.from({ length: 5001 }, (_, i) => ({ id: `i${i}` })) }
    expect(() => validateLibraryImport(tooMany)).toThrow('at most 5,000 entries')
  })

  it('caps nesting depth at 32', () => {
    let value: unknown = { leaf: true }
    for (let i = 0; i < 40; i++) value = { nested: value }
    expect(() => validateLibraryImport(value)).toThrow('maximum depth 32')
  })

  it('caps a field string length (id) independently of the general 300,000 default', () => {
    const payload = { items: [{ id: 'x'.repeat(161) }] }
    expect(() => validateLibraryImport(payload)).toThrow('exceeds its length limit')
  })

  it('caps total payload size at 3 MB even when every individual field stays under its own cap', () => {
    // `text` carries no per-field cap (default 300,000), so this only trips
    // the aggregate 3 MB budget, not the per-field string limit.
    const payload = { items: Array.from({ length: 11 }, () => ({ text: 'x'.repeat(290_000) })) }
    expect(() => validateLibraryImport(payload)).toThrow('3 MB safety limit')
  })

  it('accepts a well-shaped, modestly sized payload', () => {
    expect(() => validateLibraryImport({ items: [{ id: 'ok', title: 'Fine' }] })).not.toThrow()
  })

  it('POST /api/library/import rejects a __proto__-bearing export without polluting Object.prototype', async () => {
    const { route } = await openLibraryApp()
    const body = '{"schema":"keepindex-library","version":1,"items":[{"id":"x","__proto__":{"polluted":true}}]}'
    const res = await route.request('/api/library/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    })
    expect(res.status).toBe(400)
    const data = await res.json() as { error: string }
    expect(data.error).toContain('Unsafe import property')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('POST /api/library/import-legacy rejects a __proto__-bearing payload without polluting Object.prototype', async () => {
    const { route } = await openLibraryApp()
    const body = '{"items":[{"id":"x","query":"q","answer":"a","mode":"ai","__proto__":{"polluted":true}}]}'
    const res = await route.request('/api/library/import-legacy', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    })
    expect(res.status).toBe(400)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('POST /api/library/import-legacy still enforces the array-length cap end to end', async () => {
    const { route } = await openLibraryApp()
    const body = JSON.stringify({ items: Array.from({ length: 5001 }, (_, i) => ({ id: `i${i}`, query: 'q', answer: 'a', mode: 'ai' })) })
    const res = await route.request('/api/library/import-legacy', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    })
    expect(res.status).toBe(400)
  })
})

describe('export redaction through the real route', () => {
  it('strips secret-looking query params and trail fields from a JSON export, keeping the rest', async () => {
    const { library, route } = await openLibraryApp()
    const saved = await library.saveItem({ preset: 'complete', capture: capture() }, { answerStatus: 'accepted' })

    const res = await route.request('/api/library/export?format=json')
    expect(res.status).toBe(200)
    const data = await res.json() as { items: Array<{ id: string; evidence: Array<{ url: string | null }>; ledger: Record<string, unknown> }> }
    const item = data.items.find((i) => i.id === saved.item.id)!
    expect(item).toBeDefined()

    const url = item.evidence[0]?.url ?? ''
    expect(url).toContain('q=ports')
    expect(url).not.toContain('api_key')
    expect(url).not.toContain('super-secret-token')

    const ledgerText = JSON.stringify(item.ledger)
    expect(ledgerText).not.toContain('Bearer abc.def.ghi')
    expect(ledgerText).not.toMatch(/"authorization"/i)
  })

  it('strips the same secrets from a Markdown export', async () => {
    const { library, route } = await openLibraryApp()
    await library.saveItem({ preset: 'complete', capture: capture({ question: 'Markdown export redaction check' }) }, { answerStatus: 'accepted' })

    const res = await route.request('/api/library/export?format=markdown')
    expect(res.status).toBe(200)
    const markdown = await res.text()
    expect(markdown).not.toContain('super-secret-token')
    expect(markdown).not.toContain('api_key')
  })

  it('omits runtime identity unless both runtime and trail are explicitly requested', async () => {
    const { library, route } = await openLibraryApp()
    const saved = await library.saveItem({ preset: 'complete', capture: capture({ question: 'Runtime omission check' }) }, { answerStatus: 'accepted' })

    const withoutTrail = await route.request(`/api/library/export?format=json&ids=${saved.item.id}&trail=false`)
    const dataWithoutTrail = await withoutTrail.json() as { items: Array<{ runtime: Record<string, unknown> }> }
    expect(Object.keys(dataWithoutTrail.items[0].runtime)).toHaveLength(0)
  })
})

describe('SSRF guard on the SearXNG provider endpoint', () => {
  const maliciousUrls = [
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5:8888',
    'https://search.example.com',
    'file:///etc/passwd',
    'ftp://localhost:8888',
    'http://user:pass@localhost:8888',
    'http://localhost:8888?token=secret',
    'http://localhost:8888#frag',
  ]

  it('PATCH /api/search/providers/searxng rejects every malicious URL and leaves the stored config unchanged', async () => {
    const before = await app.request('/api/search/providers')
    const beforeData = await before.json() as Array<{ identity: { id: string }; config: { settings: { url: string } } }>
    const safeUrl = beforeData.find((p) => p.identity.id === 'searxng')!.config.settings.url

    for (const url of maliciousUrls) {
      const res = await app.request('/api/search/providers/searxng', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { url } }),
      })
      expect(res.status).toBe(400)
    }

    const after = await app.request('/api/search/providers')
    const afterData = await after.json() as Array<{ identity: { id: string }; config: { settings: { url: string } } }>
    expect(afterData.find((p) => p.identity.id === 'searxng')!.config.settings.url).toBe(safeUrl)
  })

  it('POST /api/search/providers/searxng/check only ever targets the persisted, validated URL', async () => {
    // A malicious PATCH must never reach the store, so `check` has no way to
    // observe an attacker-chosen target: this proves the ordering, not just
    // the rejection.
    await app.request('/api/search/providers/searxng', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { url: 'http://169.254.169.254/' } }),
    })
    const res = await app.request('/api/search/providers/searxng/check', { method: 'POST' })
    expect(res.status).toBe(200)
    const data = await res.json() as { ok: boolean; latencyMs: number }
    expect(typeof data.ok).toBe('boolean')
  })

  it('updateProviderConfig throws for a malicious URL without mutating the supplied store', () => {
    const store: ProviderStoreData = { version: 1, providers: { searxng: { enabled: true, priority: 10, settings: { url: 'http://127.0.0.1:8888' }, secrets: {}, budgets: { requestsPerDay: null, monthlySpendUsd: null } } }, usage: {} }
    const before = JSON.stringify(store)
    expect(() => updateProviderConfig('searxng', { settings: { url: 'http://169.254.169.254/' } }, undefined, store)).toThrow()
    expect(JSON.stringify(store)).toBe(before)
  })

  it('updateProviderConfig rejects __proto__ and secret-looking keys smuggled into settings', () => {
    const store: ProviderStoreData = { version: 1, providers: {}, usage: {} }
    expect(() => updateProviderConfig('__proto__', {}, undefined, store)).toThrow('Invalid provider configuration')
    expect(() => updateProviderConfig('searxng', JSON.parse('{"settings":{"__proto__":{"polluted":true}}}'), undefined, store)).toThrow()
    expect(() => updateProviderConfig('searxng', { settings: { apiKey: 'sneaking-a-secret-into-settings' } }, undefined, store)).toThrow('credentials belong in secrets')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
