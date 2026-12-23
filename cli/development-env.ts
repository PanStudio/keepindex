import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Settings that keep a development checkout away from an installed KeepIndex.
 * Compose reads them from `.env`, and COMPOSE_PROJECT_NAME wins over the fixed
 * `name: keepindex` in docker-compose.yml, so containers and volumes separate too.
 */
export const DEVELOPMENT_SETTINGS: Readonly<Record<string, string>> = {
  COMPOSE_PROJECT_NAME: 'keepindex-dev',
  KEEPINDEX_IMAGE: 'keepindex:dev',
  KEEPINDEX_PORT: '5273',
  KEEPINDEX_SEARXNG_PORT: '8988',
  KEEPINDEX_URL: 'http://localhost:5273',
  SEARXNG_URL: 'http://127.0.0.1:8988',
}

/** Returns `.env` text with the development settings applied and every other line kept. */
export function applyDevelopmentSettings(current: string): string {
  const pending = new Map(Object.entries(DEVELOPMENT_SETTINGS))
  const lines = current === '' ? [] : current.replace(/\r?\n$/, '').split(/\r?\n/)
  const kept: string[] = []
  for (const line of lines) {
    const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]
    if (key === undefined || !(key in DEVELOPMENT_SETTINGS)) {
      kept.push(line)
      continue
    }
    const value = pending.get(key)
    if (value === undefined) continue
    kept.push(`${key}=${value}`)
    pending.delete(key)
  }
  if (pending.size > 0) {
    if (kept.length > 0) kept.push('')
    kept.push('# Development stack, separate from an installed KeepIndex (bun run dev:setup).')
    for (const [key, value] of pending) kept.push(`${key}=${value}`)
  }
  return `${kept.join('\n')}\n`
}

/** Folders that the `keepindex` Compose project was started from. */
function installedFolders(): string[] {
  const listed = spawnSync('docker', [
    'ps', '--all', '--filter', 'label=com.docker.compose.project=keepindex',
    '--format', '{{.Label "com.docker.compose.project.working_dir"}}',
  ], { encoding: 'utf8' })
  if (listed.status !== 0) {
    throw new Error('Docker did not answer, so this checkout could not be compared with your installed KeepIndex. Start Docker and try again.')
  }
  return listed.stdout.split('\n').map((line) => line.trim()).filter(Boolean)
}

export function setUpDevelopment(root: string, installed: readonly string[]): string {
  const real = (path: string) => (existsSync(path) ? realpathSync(path) : resolve(path))
  if (installed.some((folder) => real(folder) === real(root))) {
    throw new Error(`Your installed KeepIndex runs from ${root}. Develop in a separate clone, or its data would appear to vanish.`)
  }
  const path = resolve(root, '.env')
  writeFileSync(path, applyDevelopmentSettings(existsSync(path) ? readFileSync(path, 'utf8') : ''), { mode: 0o600 })
  chmodSync(path, 0o600)
  return path
}

if (import.meta.main) {
  try {
    const path = setUpDevelopment(resolve(dirname(fileURLToPath(import.meta.url)), '..'), installedFolders())
    console.log(`Updated ${path}. Docker Compose in this checkout now uses the keepindex-dev project on ports 5273 and 8988.`)
  } catch (error) {
    console.error(`dev:setup: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
