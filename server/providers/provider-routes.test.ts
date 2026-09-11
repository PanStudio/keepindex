import { afterAll, describe, expect, test } from 'bun:test'
import { app } from '../index'

describe('Search Provider Routes', () => {
  test('GET /api/search/providers returns sanitized descriptions', async () => {
    const res = await app.request('/api/search/providers')
    expect(res.status).toBe(200)
    const data = await res.json() as Array<{
      identity: { id: string }
      config: { hasSecrets: Record<string, boolean>; secrets?: unknown }
    }>

    expect(Array.isArray(data)).toBe(true)
    expect(data.length).toBeGreaterThanOrEqual(1)
    const searxng = data.find((p) => p.identity.id === 'searxng')
    expect(searxng).toBeDefined()

    for (const provider of data) {
      expect(provider.config.hasSecrets).toBeDefined()
      expect(provider.config.secrets).toBeUndefined()
    }
  })

  test('PATCH /api/search/providers/:id updates settings and validates fields', async () => {
    // Valid update
    const patchRes = await app.request('/api/search/providers/searxng', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        priority: 15,
        settings: { url: 'http://127.0.0.1:8888' },
        budgets: { requestsPerDay: 500, monthlySpendUsd: null },
      }),
    })
    expect(patchRes.status).toBe(200)
    const updated = await patchRes.json() as {
      config: { priority: number; budgets: { requestsPerDay: number | null } }
    }
    expect(updated.config.priority).toBe(15)
    expect(updated.config.budgets.requestsPerDay).toBe(500)

    // Invalid budget (negative)
    const badBudget = await app.request('/api/search/providers/searxng', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgets: { requestsPerDay: -10 },
      }),
    })
    expect(badBudget.status).toBe(400)

    // Non-existent provider
    const notFound = await app.request('/api/search/providers/non-existent-provider', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 1 }),
    })
    expect(notFound.status).toBe(404)
  })

  test('POST /api/search/providers/:id/check runs provider check', async () => {
    const res = await app.request('/api/search/providers/searxng/check', {
      method: 'POST',
    })
    expect(res.status).toBe(200)
    const data = await res.json() as { ok: boolean; latencyMs: number }
    expect(typeof data.ok).toBe('boolean')
    expect(typeof data.latencyMs).toBe('number')
  })

  test('GET /api/search/providers/usage returns usage records', async () => {
    const res = await app.request('/api/search/providers/usage')
    expect(res.status).toBe(200)
    const data = await res.json() as Record<string, unknown>
    expect(typeof data).toBe('object')
  })

  test('rejects cross-site modifying requests', async () => {
    const res = await app.request('/api/search/providers/searxng', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ priority: 1 }),
    })
    expect(res.status).toBe(403)
  })

  afterAll(async () => {
    await app.request('/api/search/providers/searxng', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        priority: 10,
        budgets: { requestsPerDay: null, monthlySpendUsd: null },
      }),
    })
  })
})
