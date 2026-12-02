import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import app from './index'

// KeepIndex only indexes below /home or /mnt.
const parent = join(homedir(), '.cache', 'keepindex-tests')
let root = ''
let resourceId = ''

beforeAll(async () => {
  await mkdir(parent, { recursive: true })
  root = await mkdtemp(join(parent, 'file-route-'))
  await writeFile(join(root, 'rota.txt'), 'Rota\n\nWeek 49: Mira\nWeek 50: Tomas\nEscalation: #heron\n')
  const response = await app.request('/api/knowledge/index', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: root, label: 'file-route' }) })
  const payload = await response.json() as { resource?: { id: string }; error?: string }
  expect(payload.error).toBeUndefined()
  resourceId = payload.resource!.id
})

afterAll(async () => {
  if (resourceId) await app.request(`/api/knowledge/resources/${resourceId}`, { method: 'DELETE' })
  if (root) await rm(root, { recursive: true, force: true })
})

describe('/api/knowledge/file line numbers', () => {
  it('reports the line count an editor shows for a file ending in a newline', async () => {
    const params = new URLSearchParams({ path: join(root, 'rota.txt'), startLine: '1', endLine: '50' })
    const file = await (await app.request(`/api/knowledge/file?${params}`)).json() as { totalLines: number; endLine: number; content: string }
    expect(file.totalLines).toBe(5)
    expect(file.endLine).toBe(5)
    expect(file.content.endsWith('Escalation: #heron')).toBe(true)
  })

  it('indexes the file as one chunk ending on line 5', async () => {
    const search = await (await app.request(`/api/knowledge/search?q=${encodeURIComponent('Week 50 Tomas')}`)).json() as { results?: Array<{ filePath?: string; endLine?: number }> }
    const hit = (search.results ?? []).find((result) => result.filePath?.endsWith('rota.txt'))
    expect(hit?.endLine).toBe(5)
  })
})
