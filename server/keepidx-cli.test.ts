import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_KEEPINDEX_URL,
  KEEPINDEX_VERSION,
  composeSignalPolicy,
  formatPlainStatus,
  formatVersionReport,
  inspectDatabasePath,
  isValidInferenceUrl,
  parseCliArgs,
  resolveDatabasePath,
  resolveKeepIndexUrl,
  KEEPINDEX_HEALTH_PROBE_TIMEOUT_MS,
  runCli,
  shapeHealthStatus,
} from '../cli'

function outputHarness() {
  let stdout = ''
  let stderr = ''
  return {
    writeOut(text: string) { stdout += text },
    writeErr(text: string) { stderr += text },
    stdout: () => stdout,
    stderr: () => stderr,
  }
}

const HEALTH_PAYLOAD = {
  status: 'degraded',
  healthScore: 70,
  searxng: true,
  llm: false,
  database: true,
  databasePath: '/data/keepindex.sqlite',
  persistence: 'sqlite-wal',
  knowledge: { resources: 2, unavailable: 1 },
  modelCount: 3,
  activeModel: 'local-model',
}

describe('keepidx argument parsing', () => {
  test('defaults to help and supports command help in both forms', () => {
    expect(parseCliArgs([])).toEqual({ command: 'help', url: undefined, json: false, detach: false })
    expect(parseCliArgs(['help', 'status']).helpTarget).toBe('status')
    expect(parseCliArgs(['status', '--help']).helpTarget).toBe('status')
  })

  test('parses status JSON and a URL before or after the command', () => {
    expect(parseCliArgs(['--url', 'http://localhost:9000', 'status', '--json'])).toEqual({
      command: 'status',
      url: 'http://localhost:9000',
      json: true,
      detach: false,
    })
    expect(parseCliArgs(['start', '--detach', '--url=http://localhost:9001'])).toEqual({
      command: 'start',
      url: 'http://localhost:9001',
      json: false,
      detach: true,
    })
  })

  test('rejects unknown commands, invalid option combinations, and missing values', () => {
    expect(() => parseCliArgs(['search'])).toThrow('unknown command')
    expect(() => parseCliArgs(['doctor', '--json'])).toThrow('--json is only valid with status')
    expect(() => parseCliArgs(['status', '--detach'])).toThrow('--detach is only valid with start')
    expect(() => parseCliArgs(['status', '--url'])).toThrow('--url requires a value')
  })
})

describe('keepidx configuration precedence and safety', () => {
  test('uses CLI override, KeepIndex environment, then localhost URL precedence', () => {
    const configured = { KEEPINDEX_URL: 'http://localhost:6100' }
    expect(resolveKeepIndexUrl('http://localhost:6000', configured)).toBe('http://localhost:6000')
    expect(resolveKeepIndexUrl(undefined, configured)).toBe('http://localhost:6100')
    expect(resolveKeepIndexUrl(undefined, { KEEPINDEX_URL: '   ' })).toBe(DEFAULT_KEEPINDEX_URL)
    expect(resolveKeepIndexUrl(undefined, {})).toBe(DEFAULT_KEEPINDEX_URL)
  })

  test('rejects URL credentials and public/cloud inference hosts', () => {
    expect(() => resolveKeepIndexUrl('http://person:secret@localhost:5173', {})).toThrow('credentials')
    expect(isValidInferenceUrl('http://127.0.0.1:8080')).toBe(true)
    expect(isValidInferenceUrl('http://192.168.1.20:8080')).toBe(true)
    expect(isValidInferenceUrl('http://100.64.12.8:8080')).toBe(true)
    expect(isValidInferenceUrl('http://host.docker.internal:8080')).toBe(true)
    expect(isValidInferenceUrl('http://llama.local:8080')).toBe(true)
    expect(isValidInferenceUrl('https://api.openai.com')).toBe(true)
    expect(isValidInferenceUrl('https://inference.example.com')).toBe(true)
  })

  test('uses only the canonical database setting and checks safe file targets', () => {
    const cwd = process.cwd()
    expect(resolveDatabasePath({
      KEEPINDEX_DB_PATH: 'server/current.sqlite',
    }, cwd)).toBe(`${cwd}/server/current.sqlite`)
    expect(resolveDatabasePath({}, cwd)).toBe(`${cwd}/server/keepindex.sqlite`)
    expect(inspectDatabasePath('/')).toEqual({
      ok: false,
      detail: 'must identify a database file, not a root or device path',
    })
    expect(inspectDatabasePath(`${cwd}/server/keepindex.txt`).ok).toBe(false)
    expect(inspectDatabasePath(`${cwd}/server/keepindex.sqlite`).ok).toBe(true)
  })
})

describe('formatVersionReport', () => {
  test('reports a prerelease server as older than the matching CLI release', () => {
    expect(formatVersionReport(`${KEEPINDEX_VERSION}-rc.1`))
      .toContain('the server is older than this CLI. Rebuild and restart it')
  })

  test('treats build metadata as equal in precedence', () => {
    const report = formatVersionReport(`${KEEPINDEX_VERSION}+abc`)
    expect(report).toContain('Run the same release for both.')
    expect(report).not.toMatch(/older|newer/)
  })

  test('gives no ordering direction for an unparsable server version', () => {
    const report = formatVersionReport('not-semver')
    expect(report).toContain(`server version not-semver differs from CLI version ${KEEPINDEX_VERSION}`)
    expect(report).not.toMatch(/older|newer/)
  })
})

describe('keepidx status output', () => {
  test('shapes the existing health response deterministically', () => {
    const shaped = shapeHealthStatus(HEALTH_PAYLOAD, 'http://localhost:5173')
    expect(shaped).toEqual({
      status: 'degraded',
      url: 'http://localhost:5173',
      healthScore: 70,
      providers: { searxng: true, localInference: false },
      database: { available: true, path: '/data/keepindex.sqlite', persistence: 'sqlite-wal' },
      index: { resources: 2, unavailable: 1 },
      models: { active: 'local-model', count: 3 },
    })
    expect(formatPlainStatus(shaped)).toContain('SearXNG: ready\nAI endpoint: unavailable')
  })

  test('status --json emits one stable object and uses /api/health', async () => {
    const output = outputHarness()
    let requestedUrl = ''
    const code = await runCli(['status', '--json'], {
      env: { KEEPINDEX_URL: 'http://localhost:7000/' },
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      fetch: async (input) => {
        requestedUrl = String(input)
        return Response.json(HEALTH_PAYLOAD)
      },
    })
    expect(code).toBe(0)
    expect(requestedUrl).toBe('http://localhost:7000/api/health')
    expect(output.stderr()).toBe('')
    expect(JSON.parse(output.stdout())).toEqual({
      ...shapeHealthStatus(HEALTH_PAYLOAD, 'http://localhost:7000'),
      serverVersion: null,
      cliVersion: KEEPINDEX_VERSION,
      versionMismatch: true,
    })
    expect(output.stdout().split('\n')).toHaveLength(2)
  })

  async function statusWith(payload: unknown, args: string[] = ['status']) {
    const output = outputHarness()
    const code = await runCli(args, {
      env: {},
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      fetch: async () => Response.json(payload),
    })
    expect(code).toBe(0)
    return output.stdout()
  }

  test('status reports a matching server version without a warning', async () => {
    const out = await statusWith({ ...HEALTH_PAYLOAD, version: KEEPINDEX_VERSION })
    expect(out).toContain(`Server version: ${KEEPINDEX_VERSION}\n`)
    expect(out).not.toContain('Warning')
  })

  test('status warns when the server version differs', async () => {
    const out = await statusWith({ ...HEALTH_PAYLOAD, version: '0.0.1' })
    expect(out).toContain('Server version: 0.0.1')
    expect(out).toContain(`Warning: server version 0.0.1 differs from CLI version ${KEEPINDEX_VERSION}; the server is older than this CLI. Rebuild and restart it`)
  })

  test('status warns when the server version is missing without claiming why', async () => {
    const out = await statusWith(HEALTH_PAYLOAD)
    expect(out).toContain('Server version: unknown')
    expect(out).toContain(`Warning: the server did not report a version; it may be older than this CLI ${KEEPINDEX_VERSION}.`)
    expect(out).not.toContain('predates')
  })

  test('status tells the user to update the CLI when the server is newer', async () => {
    const out = await statusWith({ ...HEALTH_PAYLOAD, version: '99.0.0' })
    expect(out).toContain('the server is newer than this CLI. Update keepidx to match the server.')
    expect(out).not.toContain('Rebuild')
  })

  test('status orders versions by SemVer precedence', async () => {
    const [maj, min, pat] = KEEPINDEX_VERSION.split('.').map(Number)
    const pre = await statusWith({ ...HEALTH_PAYLOAD, version: `${KEEPINDEX_VERSION}-1` })
    expect(pre).toContain('the server is older than this CLI')
    const build = await statusWith({ ...HEALTH_PAYLOAD, version: `${KEEPINDEX_VERSION}+build.7` })
    expect(build).not.toMatch(/older|newer/)
    expect(build).toContain('Run the same release for both.')
    const nextPatch = await statusWith({ ...HEALTH_PAYLOAD, version: `${maj}.${min}.${pat + 1}` })
    expect(nextPatch).toContain('newer')
    const junk = await statusWith({ ...HEALTH_PAYLOAD, version: 'dev' })
    expect(junk).not.toMatch(/older|newer/)
  })

  test('status --json includes version fields', async () => {
    const same = JSON.parse(await statusWith({ ...HEALTH_PAYLOAD, version: KEEPINDEX_VERSION }, ['status', '--json']))
    expect(same).toMatchObject({ serverVersion: KEEPINDEX_VERSION, cliVersion: KEEPINDEX_VERSION, versionMismatch: false, status: 'degraded' })
    const diff = JSON.parse(await statusWith({ ...HEALTH_PAYLOAD, version: '9.9.9' }, ['status', '--json']))
    expect(diff).toMatchObject({ serverVersion: '9.9.9', versionMismatch: true })
  })

  test('status failures are concise and return a failure exit code', async () => {
    const output = outputHarness()
    const code = await runCli(['status'], {
      env: {},
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      fetch: async () => { throw new Error('connection failed with token=do-not-print') },
    })
    expect(code).toBe(1)
    expect(output.stdout()).toBe('')
    expect(output.stderr()).toBe('keepidx: cannot reach KeepIndex at http://localhost:5173\n')
    expect(output.stderr()).not.toContain('do-not-print')
  })

  test('status --json keeps failure output machine-readable', async () => {
    const output = outputHarness()
    const code = await runCli(['status', '--json'], {
      env: {},
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      fetch: async () => new Response('unavailable', { status: 503 }),
    })
    expect(code).toBe(1)
    expect(output.stderr()).toBe('')
    expect(JSON.parse(output.stdout())).toEqual({
      error: 'health-request-failed',
      statusCode: 503,
      url: 'http://localhost:5173',
    })
  })
})

describe('keepidx command behavior', () => {
  test('foreground Compose receives one graceful terminal signal', () => {
    expect(composeSignalPolicy('linux')).toEqual({
      detached: true,
      forwardInterrupt: true,
      signalProcessGroup: true,
    })
    expect(composeSignalPolicy('darwin')).toEqual({
      detached: true,
      forwardInterrupt: true,
      signalProcessGroup: true,
    })
    expect(composeSignalPolicy('win32')).toEqual({
      detached: false,
      forwardInterrupt: false,
      signalProcessGroup: false,
    })
  })

  test('help and version succeed without external services', async () => {
    const help = outputHarness()
    expect(await runCli(['help'], { writeOut: help.writeOut, writeErr: help.writeErr })).toBe(0)
    expect(help.stdout()).toContain('keepidx — KeepIndex local operations')

    const version = outputHarness()
    expect(await runCli(['version'], { writeOut: version.writeOut, writeErr: version.writeErr })).toBe(0)
    expect(version.stdout()).toBe(`keepidx ${KEEPINDEX_VERSION}\n`)
  })

  test('start delegates to Compose and preserves its failure exit code', async () => {
    const output = outputHarness()
    let detached: boolean | null = null
    const code = await runCli(['start', '--detach'], {
      env: {},
      projectRoot: '/project',
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      runCompose: async (root, isDetached) => {
        expect(root).toBe('/project')
        detached = isDetached
        return 9
      },
    })
    expect(detached).toBe(true)
    expect(code).toBe(9)
    expect(output.stderr()).toBe('keepidx: Docker Compose exited with status 9\n')
  })

  test('start fails actionably when the Docker daemon is unavailable', async () => {
    const output = outputHarness()
    let composeCalled = false
    const code = await runCli(['start'], {
      env: {},
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: (_command, args) => ({ ok: args[0] !== 'info', detail: 'available' }),
      runCompose: async () => {
        composeCalled = true
        return 0
      },
    })
    expect(code).toBe(1)
    expect(composeCalled).toBe(false)
    expect(output.stderr()).toBe('keepidx: Docker is installed, but its daemon is not available.\n')
  })

  test('open prints the URL when no safe platform opener succeeds', async () => {
    const output = outputHarness()
    const code = await runCli(['open', '--url', 'http://localhost:8123'], {
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      openUrl: async () => false,
    })
    expect(code).toBe(0)
    expect(output.stdout()).toBe('http://localhost:8123\n')
  })

  test('doctor accepts an explicitly configured remote endpoint without printing its path', async () => {
    const output = outputHarness()
    const code = await runCli(['doctor'], {
      env: { LLM_URL: 'https://api.example.com/secret-model' },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async () => false,
    })
    expect(code).toBe(0)
    expect(output.stdout()).toContain('[ok] Inference URL: https://api.example.com')
    expect(output.stdout()).not.toContain('secret-model')
  })

  test('doctor never prints rejected URL credentials', async () => {
    const output = outputHarness()
    const code = await runCli(['doctor'], {
      env: { LLM_URL: 'http://private-user:do-not-print@localhost:8080' },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async () => false,
    })
    expect(code).toBe(1)
    expect(output.stdout()).toContain('[fail] Inference URL: invalid HTTP(S) inference endpoint')
    expect(output.stdout()).not.toContain('private-user')
    expect(output.stdout()).not.toContain('do-not-print')
  })

  test('doctor probes native Ollama at /api/tags', async () => {
    const output = outputHarness()
    const probes: string[] = []
    const code = await runCli(['doctor'], {
      env: {
        KEEPINDEX_INFERENCE_PROVIDER: 'ollama',
        LLM_URL: 'http://127.0.0.1:11434',
      },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async (url) => {
        probes.push(url)
        return url.endsWith('/api/tags')
      },
    })
    expect(code).toBe(0)
    expect(probes).toContain('http://127.0.0.1:11434/api/tags')
    expect(probes.some((url) => url.endsWith('/v1/models'))).toBe(false)
    expect(output.stdout()).toContain('[ok] Inference provider: ollama')
    expect(output.stdout()).toContain('[ok] AI endpoint: reachable')
  })

  test('doctor probes OpenAI-compatible servers at /v1/models', async () => {
    const output = outputHarness()
    const inferenceProbes: string[] = []
    const code = await runCli(['doctor'], {
      env: {
        KEEPINDEX_INFERENCE_PROVIDER: 'openai-compatible',
        LLM_URL: 'http://inference:8080',
      },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async (url) => {
        if (url.startsWith('http://inference:8080')) inferenceProbes.push(url)
        return url.endsWith('/v1/models')
      },
    })
    expect(code).toBe(0)
    expect(inferenceProbes).toEqual(['http://inference:8080/v1/models'])
    expect(output.stdout()).toContain('[ok] Inference provider: openai-compatible')
  })

  test('doctor waits long enough for a degraded KeepIndex health check', async () => {
    // A cold /api/health probes unreachable dependencies in parallel for up to 2.5s,
    // plus the knowledge load; a 2.5s budget reported a running instance as down.
    const output = outputHarness()
    const timeouts = new Map<string, number | undefined>()
    await runCli(['doctor', '--url', 'http://127.0.0.1:5273'], {
      env: { SEARXNG_URL: 'http://127.0.0.1:5279', LLM_URL: 'http://127.0.0.1:5279' },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'occupied',
      probeUrl: async (url, _headers, _redirect, timeoutMs) => {
        timeouts.set(url, timeoutMs)
        return url.endsWith('/api/health')
      },
    })
    expect(timeouts.get('http://127.0.0.1:5273/api/health')).toBe(KEEPINDEX_HEALTH_PROBE_TIMEOUT_MS)
    expect(KEEPINDEX_HEALTH_PROBE_TIMEOUT_MS).toBeGreaterThanOrEqual(5000)
    // Dependency probes keep the default short budget.
    expect(timeouts.get('http://127.0.0.1:5279/healthz')).toBeUndefined()
    expect(output.stdout()).toContain('[ok] KeepIndex API: reachable')
    expect(output.stdout()).toContain('[ok] KeepIndex port: 5273 in use by a responding service')
  })

  test('doctor does not call a free dependency port "available" beside an unreachable service', async () => {
    const output = outputHarness()
    await runCli(['doctor', '--url', 'http://127.0.0.1:5273'], {
      env: { SEARXNG_URL: 'http://127.0.0.1:5279', LLM_URL: 'http://127.0.0.1:5280' },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async () => false,
    })
    expect(output.stdout()).toContain('[ok] SearXNG port: 5279 free; nothing is listening there yet')
    expect(output.stdout()).toContain('[warn] SearXNG: unreachable')
    expect(output.stdout()).not.toContain('5279 available')
  })

  test('doctor auto-detects either bounded local inference protocol', async () => {
    const output = outputHarness()
    const probes: string[] = []
    const code = await runCli(['doctor'], {
      env: { KEEPINDEX_INFERENCE_PROVIDER: 'auto' },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async (url) => {
        probes.push(url)
        return url.endsWith('/api/tags')
      },
    })
    expect(code).toBe(0)
    expect(probes).toContain('http://127.0.0.1:8080/v1/models')
    expect(probes).toContain('http://127.0.0.1:8080/api/tags')
    expect(output.stdout()).toContain('[ok] Inference provider: auto (OpenAI-compatible or native Ollama)')
  })

  test('doctor authenticates only inference probes and rejects their redirects', async () => {
    const output = outputHarness()
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const code = await runCli(['doctor'], {
      env: {
        KEEPINDEX_INFERENCE_PROVIDER: 'openai-compatible',
        LLM_URL: 'http://inference:8080',
        LLM_API_KEY: '  private-gateway-token  ',
      },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      fetch: async (input, init) => {
        requests.push({ url: String(input), init })
        return Response.json({})
      },
    })
    expect(code).toBe(0)
    const inference = requests.filter(({ url }) => url.startsWith('http://inference:8080/'))
    expect(inference).toHaveLength(1)
    expect(new Headers(inference[0].init?.headers).get('Authorization')).toBe('Bearer private-gateway-token')
    expect(inference[0].init?.redirect).toBe('error')
    for (const request of requests.filter(({ url }) => !url.startsWith('http://inference:8080/'))) {
      expect(new Headers(request.init?.headers).has('Authorization')).toBe(false)
    }
    expect(output.stdout() + output.stderr()).not.toContain('private-gateway-token')
  })

  test('doctor rejects an unsupported inference provider deterministically', async () => {
    const output = outputHarness()
    const code = await runCli(['doctor'], {
      env: { KEEPINDEX_INFERENCE_PROVIDER: 'hosted-cloud' },
      cwd: process.cwd(),
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async () => false,
    })
    expect(code).toBe(1)
    expect(output.stdout()).toContain(
      '[fail] Inference provider: KEEPINDEX_INFERENCE_PROVIDER must be auto, openai-compatible, or ollama'
    )
    expect(output.stdout()).not.toContain('hosted-cloud')
  })

  test('unknown commands are usage errors with exit code 2', async () => {
    const output = outputHarness()
    const code = await runCli(['not-a-command'], {
      writeOut: output.writeOut,
      writeErr: output.writeErr,
    })
    expect(code).toBe(2)
    expect(output.stderr()).toContain('unknown command: not-a-command')
  })
})

describe('keepidx doctor endpoint sources', () => {
  async function doctorIn(cwd: string, argv: string[], env: Record<string, string>) {
    const output = outputHarness()
    await runCli(argv, {
      env,
      cwd,
      writeOut: output.writeOut,
      writeErr: output.writeErr,
      commandVersion: () => ({ ok: true, detail: 'available' }),
      probePort: async () => 'available',
      probeUrl: async () => false,
    })
    return output.stdout()
  }

  test('reports flag, environment, dotenv file, and default origins without values', async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = mkdtempSync(join(tmpdir(), 'keepidx-doctor-'))
    try {
      writeFileSync(join(dir, '.env'), 'LLM_URL=http://127.0.0.1:9999\nSEARXNG_URL="http://127.0.0.1:8877" # local\n')
      const out = await doctorIn(dir, ['doctor', '--url', 'http://localhost:9000'], {
        LLM_URL: 'http://127.0.0.1:9999',
        SEARXNG_URL: 'http://127.0.0.1:8899',
      })
      expect(out).toContain('KeepIndex URL: http://localhost:9000 [source: --url flag]')
      expect(out).toContain('Inference URL: http://127.0.0.1:9999 [source: .env file in working directory (LLM_URL)]')
      expect(out).toContain('SearXNG URL: http://127.0.0.1:8899 [source: process environment (SEARXNG_URL)]')
      const bare = await doctorIn(dir, ['doctor'], {})
      expect(bare).toContain('KeepIndex URL: http://localhost:5173 [source: built-in default]')
      expect(bare).toContain('SearXNG URL: http://127.0.0.1:8888 [source: built-in default]')
      const overridden = await doctorIn(dir, ['doctor'], { LLM_URL: 'http://127.0.0.1:7777' })
      expect(overridden).toContain('Inference URL: http://127.0.0.1:7777 [source: process environment (LLM_URL)]')
      expect(overridden).not.toContain('9999')
      const quoted = await doctorIn(dir, ['doctor'], { SEARXNG_URL: 'http://127.0.0.1:8877' })
      expect(quoted).toContain('SearXNG URL: http://127.0.0.1:8877 [source: .env file in working directory (SEARXNG_URL)]')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('keepidx version', () => {
  test('matches the package version', async () => {
    const pkg = await Bun.file(new URL('../package.json', import.meta.url)).json() as { version: string }
    expect(KEEPINDEX_VERSION).toBe(pkg.version)
  })
})
