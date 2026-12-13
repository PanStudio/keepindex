import { expect, it } from 'bun:test'
import app from './index'
import pkg from '../package.json'

it('/api/health reports the package version', async () => {
  const response = await app.request('http://localhost:5173/api/health')
  const body = await response.json() as { version?: string }
  expect(body.version).toBe(pkg.version)
})
