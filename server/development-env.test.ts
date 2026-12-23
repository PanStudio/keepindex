import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyDevelopmentSettings, DEVELOPMENT_SETTINGS, setUpDevelopment } from '../cli/development-env'

const fixtures = resolve(process.env.KEEPINDEX_TEST_TMPDIR ?? join(import.meta.dir, '..', 'test-results', 'tmp'))
let root = ''

beforeEach(() => {
  mkdirSync(fixtures, { recursive: true })
  root = mkdtempSync(join(fixtures, 'development-env-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const values = (text: string) => Object.fromEntries(
  text.split('\n').filter((line) => /^[A-Z_]+=/.test(line)).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
)

describe('development checkout settings', () => {
  it('replaces the installed ports and keeps the model settings and comments', () => {
    const result = applyDevelopmentSettings('# mine\nKEEPINDEX_PORT=5173\nLLM_URL=http://127.0.0.1:8080\nLLM_API_KEY=a=b\nKEEPINDEX_PORT=5174\n')
    expect(values(result)).toEqual({ ...DEVELOPMENT_SETTINGS, LLM_URL: 'http://127.0.0.1:8080', LLM_API_KEY: 'a=b' })
    expect(result.match(/^KEEPINDEX_PORT=/gm)).toHaveLength(1)
    expect(result.startsWith('# mine\n')).toBe(true)
  })

  it('changes nothing on a second run', () => {
    const once = applyDevelopmentSettings('')
    expect(applyDevelopmentSettings(once)).toBe(once)
  })

  it('writes an owner-only file when the install lives elsewhere', () => {
    const path = setUpDevelopment(root, [join(root, 'another-folder')])
    expect(values(readFileSync(path, 'utf8'))).toEqual({ ...DEVELOPMENT_SETTINGS })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('refuses the folder the installed KeepIndex runs from, also through a symlink', () => {
    const install = join(root, 'install')
    const link = join(root, 'link')
    mkdirSync(install)
    writeFileSync(join(install, '.env'), 'KEEPINDEX_PORT=5173\n')
    symlinkSync(install, link)
    expect(() => setUpDevelopment(link, [install])).toThrow('separate clone')
    expect(readFileSync(join(install, '.env'), 'utf8')).toBe('KEEPINDEX_PORT=5173\n')
  })
})
