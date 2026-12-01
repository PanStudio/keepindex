/**
 * Large local-index benchmark.
 *
 * Generates a deterministic synthetic corpus, starts an isolated KeepIndex
 * server with its own temporary SQLite database, and measures indexing time,
 * resident memory, API/event-loop responsiveness during indexing and refresh,
 * and warm local retrieval latency. It never touches the user's database or
 * configured knowledge resources.
 *
 *   bun scripts/bench-index.ts --chunks 160000 --output /tmp/index-bench.json
 *   bun scripts/bench-index.ts --app-dir /path/to/other/checkout ...
 *
 * The corpus lives under ~/.cache/keepindex-bench because KeepIndex only
 * indexes directories below /home or /mnt.
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

declare const Bun: {
  version: string
  sleep(ms: number): Promise<void>
  spawn(command: string[], options: { cwd: string; env: Record<string, string | undefined>; stdout: 'ignore'; stderr: 'pipe' }): { pid: number; kill(): void; exited: Promise<number> }
  $: (strings: TemplateStringsArray, ...values: unknown[]) => { text(): Promise<string> }
}

function argumentValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback
}

const targetChunks = Number(argumentValue('--chunks', '160000'))
const chunksPerFile = Number(argumentValue('--chunks-per-file', '20'))
const appDir = resolve(argumentValue('--app-dir', process.cwd()))
const port = Number(argumentValue('--port', '5199'))
const output = argumentValue('--output', '')
const label = argumentValue('--label', 'current')
const skipRefresh = process.argv.includes('--skip-refresh')
const corpusRoot = resolve(argumentValue('--corpus-dir', join(homedir(), '.cache', 'keepindex-bench', `corpus-${targetChunks}`)))
const fileCount = Math.ceil(targetChunks / chunksPerFile)
const baseUrl = `http://127.0.0.1:${port}`

// Deterministic PRNG so every run indexes byte-identical content.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SYLLABLES = ['ka', 'lo', 'ri', 'ten', 'mar', 'vis', 'dor', 'el', 'qua', 'sen', 'ti', 'ber', 'ox', 'lan', 'mi', 'ret', 'sol', 'ga', 'nu', 'pha']

function buildVocabulary(size: number, random: () => number): string[] {
  const words = new Set<string>()
  while (words.size < size) {
    const length = 2 + Math.floor(random() * 3)
    let word = ''
    for (let index = 0; index < length; index++) word += SYLLABLES[Math.floor(random() * SYLLABLES.length)]
    words.add(word)
  }
  return [...words]
}

/** Planted facts give the benchmark real retrieval targets inside noise. */
export const PLANTED_FACTS = [
  { file: 17, query: 'kestrel retention policy', text: 'The approved Kestrel retention policy keeps audit archives for 37 days with mandatory encryption.' },
  { file: 311, query: 'orchard gateway port', text: 'Orchard gateway listens on port 7431 and rejects plaintext upgrades.' },
  { file: 2048, query: 'lumen-cache eviction', text: 'lumen-cache eviction uses a two-queue policy with a 12 minute idle window.' },
  { file: 4095, query: 'basalt 3.2.1 changelog', text: 'Basalt 3.2.1 changelog: fixed the ledger replay deadlock and added checksum repair.' },
  { file: 7001, query: 'heron onboarding checklist', text: 'Heron onboarding checklist requires a signed data agreement before workspace access.' },
]

async function ensureCorpus(): Promise<{ files: number; bytes: number }> {
  const marker = join(corpusRoot, '.complete')
  const existing = await readFile(marker, 'utf8').catch(() => '')
  if (existing) return JSON.parse(existing) as { files: number; bytes: number }
  await rm(corpusRoot, { recursive: true, force: true })
  const random = mulberry32(1789)
  const vocabulary = buildVocabulary(24_000, random)
  let bytes = 0
  const factsByFile = new Map(PLANTED_FACTS.map((fact) => [fact.file, fact.text]))
  for (let fileIndex = 0; fileIndex < fileCount; fileIndex++) {
    const directory = join(corpusRoot, `area-${String(Math.floor(fileIndex / 200)).padStart(3, '0')}`)
    if (fileIndex % 200 === 0) await mkdir(directory, { recursive: true })
    const lines: string[] = [`# Note ${fileIndex} ${vocabulary[fileIndex % vocabulary.length]}`, '']
    // chunkText targets ~1100 characters with line-granular overlap. Measured
    // on this generator, ~1100 new characters per chunk yields the requested count.
    const targetChars = chunksPerFile * 1110
    let chars = 0
    while (chars < targetChars) {
      const words: string[] = []
      const length = 8 + Math.floor(random() * 10)
      // A Zipf-like skew makes common words common and rare words rare.
      for (let index = 0; index < length; index++) {
        words.push(vocabulary[Math.floor(vocabulary.length * random() ** 2.4)])
      }
      const line = `${words.join(' ')}.`
      lines.push(line)
      chars += line.length + 1
      if (random() < 0.12) {
        lines.push('')
        chars += 1
      }
    }
    const fact = factsByFile.get(fileIndex)
    if (fact) lines.splice(Math.floor(lines.length / 2), 0, '', fact, '')
    const text = lines.join('\n')
    bytes += text.length
    await writeFile(join(directory, `note-${fileIndex}.md`), text)
  }
  const summary = { files: fileCount, bytes }
  await writeFile(marker, JSON.stringify(summary))
  return summary
}

// Plain timer sleep. In Bun 1.3.10 three concurrent `Bun.sleep` calls issued at
// the instant the index job completed never resolved (see docs/benchmarks/2026-09-11-v1.2).
function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

type Sample = { at: number; latencyMs: number; ok: boolean; status: number | null }

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Math.round(sorted[index] * 10) / 10
}

function summarize(samples: Sample[]) {
  const latencies = samples.map((sample) => sample.latencyMs)
  return {
    count: samples.length,
    failures: samples.filter((sample) => !sample.ok).length,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    max: latencies.length ? Math.round(Math.max(...latencies)) : null,
  }
}

async function rssMiB(pid: number): Promise<{ rss: number; hwm: number } | null> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  const rss = /VmRSS:\s+(\d+)/.exec(status)?.[1]
  const hwm = /VmHWM:\s+(\d+)/.exec(status)?.[1]
  return rss && hwm ? { rss: Math.round(Number(rss) / 1024), hwm: Math.round(Number(hwm) / 1024) } : null
}

const benchStartedAt = performance.now()
let lastProgress = { message: 'starting', at: performance.now() }
function progress(message: string): void {
  lastProgress = { message, at: performance.now() }
  console.error(`[bench ${((performance.now() - benchStartedAt) / 1000).toFixed(1)}s] ${message}`)
}
// A heartbeat makes a silent stall visible: it names the last phase reached
// and how long ago, without keeping the process alive on its own.
const heartbeat = setInterval(() => {
  const idleSeconds = (performance.now() - lastProgress.at) / 1000
  if (idleSeconds >= 30) console.error(`[bench heartbeat] no progress for ${idleSeconds.toFixed(0)}s; last: ${lastProgress.message}`)
}, 30_000)
;(heartbeat as unknown as { unref?: () => void }).unref?.()

async function timedFetch(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<Sample & { body: unknown }> {
  const startedAt = performance.now()
  const controller = new AbortController()
  const attempt = (async () => {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Origin: baseUrl, ...(init?.headers ?? {}) },
    })
    const body = await response.json().catch(() => null)
    return { at: Date.now(), latencyMs: performance.now() - startedAt, ok: response.ok, status: response.status, body }
  })()
  // A hard watchdog: a response whose body never completes is recorded as a
  // failure instead of stalling the benchmark indefinitely.
  let timer: ReturnType<typeof setTimeout> | undefined
  const watchdog = new Promise<Sample & { body: unknown }>((resolveTimeout) => {
    timer = setTimeout(() => {
      controller.abort()
      progress(`request exceeded ${timeoutMs} ms and was abandoned: ${init?.method ?? 'GET'} ${path}`)
      resolveTimeout({ at: Date.now(), latencyMs: performance.now() - startedAt, ok: false, status: null, body: null })
    }, timeoutMs)
  })
  try {
    return await Promise.race([attempt, watchdog])
  } catch {
    return { at: Date.now(), latencyMs: performance.now() - startedAt, ok: false, status: null, body: null }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Polls a cheap endpoint and health while `work` runs.
 *
 * Every loop reports its own exit and the join is bounded: a loop that does
 * not stop within `JOIN_TIMEOUT_MS` after the work finishes is reported by
 * name with its last activity instead of hanging the whole benchmark. The
 * samples collected so far are still summarized.
 */
const JOIN_TIMEOUT_MS = 20_000

async function observeDuring<T>(pid: number, work: () => Promise<T>, healthPath: string | null) {
  const probes: Sample[] = []
  const health: Sample[] = []
  let peakRss = 0
  let running = true
  const lastActivity: Record<string, string> = {}
  const exited = new Set<string>()
  const loop = (name: string, intervalMs: number, step: () => Promise<void>) => (async () => {
    let iterations = 0
    while (running) {
      lastActivity[name] = `iteration ${iterations} started at ${new Date().toISOString()}`
      await step()
      iterations += 1
      lastActivity[name] = `iteration ${iterations} finished at ${new Date().toISOString()}`
      if (!running) break
      await sleep(intervalMs)
    }
    exited.add(name)
    progress(`${name} loop exited after ${iterations} iterations`)
  })()
  const probeLoop = loop('probe', 200, async () => {
    probes.push(await timedFetch('/api/ai/connections', undefined, 10_000))
  })
  const healthLoop = healthPath ? loop('health', 1000, async () => {
    health.push(await timedFetch(healthPath, undefined, 10_000))
  }) : Promise.resolve()
  const memoryLoop = loop('memory', 250, async () => {
    const memory = await rssMiB(pid)
    if (memory) peakRss = Math.max(peakRss, memory.rss)
  })
  const startedAt = performance.now()
  const result = await work()
  const durationMs = performance.now() - startedAt
  running = false
  progress('observed work finished; stopping probes')
  const joined = await Promise.race([
    Promise.all([probeLoop, healthLoop, memoryLoop]).then(() => true),
    sleep(JOIN_TIMEOUT_MS).then(() => false),
  ])
  if (!joined) {
    const pending = ['probe', 'health', 'memory'].filter((name) => !exited.has(name))
    progress(`WARNING: loops still pending after ${JOIN_TIMEOUT_MS} ms: ${pending.map((name) => `${name} (${lastActivity[name] ?? 'never ran'})`).join('; ')}`)
  }
  return { result, durationMs: Math.round(durationMs), probe: summarize(probes), health: summarize(health), peakRssMiB: peakRss, probesJoined: joined }
}

async function waitForServer(timeoutMs = 120_000): Promise<number> {
  const startedAt = performance.now()
  while (performance.now() - startedAt < timeoutMs) {
    const sample = await timedFetch('/api/ai/connections', undefined, 2000)
    if (sample.ok) return Math.round(performance.now() - startedAt)
    await sleep(100)
  }
  throw new Error('benchmark server did not start')
}

/**
 * Starts an index job. v1.2+ accepts `background` and returns 202 with a job
 * to poll; earlier releases ignore it and answer synchronously.
 */
async function runIndexJob(): Promise<Sample & { body: unknown }> {
  const startedAt = performance.now()
  const started = await timedFetch('/api/knowledge/index', {
    method: 'POST',
    body: JSON.stringify({ path: corpusRoot, label: 'bench', background: true }),
  }, 1_800_000)
  if (started.status !== 202) return started
  const jobId = (started.body as { job?: { id?: string } } | null)?.job?.id
  while (true) {
    await sleep(500)
    const jobs = await timedFetch('/api/knowledge/jobs', undefined, 10_000)
    const job = ((jobs.body as { jobs?: Array<Record<string, unknown>> } | null)?.jobs ?? []).find((entry) => entry.id === jobId)
    if (!job || (job.state !== 'queued' && job.state !== 'running')) {
      const summary = (job?.summary ?? {}) as { chunkCount?: number; fileCount?: number; capped?: boolean }
      return {
        at: Date.now(),
        latencyMs: performance.now() - startedAt,
        ok: job?.state === 'completed',
        status: job?.state === 'completed' ? 200 : 500,
        body: { indexed: summary.chunkCount ?? null, files: summary.fileCount ?? null, capped: summary.capped ?? null, job },
      }
    }
  }
}

const QUERY_SET = [
  ...PLANTED_FACTS.map((fact) => fact.query),
  'note ledger checksum',
  '"mandatory encryption"',
  'orchard gateway',
  'basalt changelog deadlock',
  'heron agreement workspace',
]

async function main() {
  const corpus = await ensureCorpus()
  progress(`corpus ready: ${corpus.files} files`)
  const workDir = join(homedir(), '.cache', 'keepindex-bench', `run-${label}-${process.pid}`)
  await mkdir(workDir, { recursive: true })
  const dbPath = join(workDir, 'bench.sqlite')
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    KEEPINDEX_DB_PATH: dbPath,
    KEEPINDEX_MAX_INDEXED_FILES: String(Math.max(fileCount + 10, 1000)),
    KEEPINDEX_MAX_INDEXED_CHUNKS: String(Math.max(targetChunks, 10_000)),
    KEEPINDEX_AI_CONNECTIONS_PATH: join(workDir, 'ai-connections.json'),
    KEEPINDEX_SEARCH_PROVIDERS_PATH: join(workDir, 'search-providers.json'),
    SEARXNG_URL: process.env.SEARXNG_URL ?? 'http://127.0.0.1:8888',
    LLM_URL: process.env.BENCH_LLM_URL ?? 'http://127.0.0.1:9',
  }
  const spawnedAt = performance.now()
  const server = Bun.spawn(['bun', 'server/production.ts'], { cwd: appDir, env, stdout: 'ignore', stderr: 'pipe' })
  const report: Record<string, unknown> = {
    label,
    appDir,
    commit: (await Bun.$`git -C ${appDir} rev-parse --short HEAD`.text().catch(() => 'unknown')).trim(),
    corpus: { ...corpus, targetChunks, chunksPerFile, path: corpusRoot },
    machine: {
      cpus: navigator.hardwareConcurrency,
      platform: process.platform,
      bun: Bun.version,
    },
  }
  try {
    await waitForServer()
    progress('server ready')
    report.startupMs = Math.round(performance.now() - spawnedAt)
    report.idleRssMiB = await rssMiB(server.pid)

    const indexing = await observeDuring(server.pid, () => runIndexJob(), '/api/health')
    report.fullIndex = {
      ...indexing,
      result: {
        ok: indexing.result.ok,
        status: indexing.result.status,
        indexed: (indexing.result.body as { indexed?: number } | null)?.indexed ?? null,
        files: (indexing.result.body as { files?: number } | null)?.files ?? null,
        capped: (indexing.result.body as { capped?: boolean } | null)?.capped ?? null,
      },
    }
    progress(`full index finished: ${JSON.stringify(report.fullIndex)}`)
    report.afterIndexRssMiB = await rssMiB(server.pid)
    report.databaseBytes = await stat(dbPath).then((value) => value.size).catch(() => null)

    const warmSamples: Sample[] = []
    const topHits: Record<string, string | null> = {}
    for (let round = 0; round < 3; round++) {
      for (const query of QUERY_SET) {
        const sample = await timedFetch(`/api/knowledge/query?q=${encodeURIComponent(query)}&limit=10`)
        if (round > 0) warmSamples.push(sample)
        const results = (sample.body as { results?: Array<{ fileName?: string }> } | null)?.results ?? []
        topHits[query] = results[0]?.fileName ?? null
      }
    }
    report.warmLocalQuery = summarize(warmSamples)
    progress('warm queries finished')
    report.plantedFactTop1 = PLANTED_FACTS.map((fact) => ({
      query: fact.query,
      expected: `note-${fact.file}.md`,
      top1: topHits[fact.query],
      hit: topHits[fact.query] === `note-${fact.file}.md`,
    }))

    if (!skipRefresh) {
      // A refresh of the same root while a reader repeatedly searches is the
      // workload that stalled the ZBook container.
      const refreshQueries: Sample[] = []
      let refreshing = true
      const reader = (async () => {
        while (refreshing) {
          refreshQueries.push(await timedFetch(`/api/knowledge/query?q=${encodeURIComponent('kestrel retention policy')}&limit=10`, undefined, 60_000))
          await sleep(300)
        }
      })()
      const refresh = await observeDuring(server.pid, () => runIndexJob(), '/api/health')
      refreshing = false
      await reader
      report.refreshDuringReads = {
        ...refresh,
        result: { ok: refresh.result.ok, status: refresh.result.status },
        readerQueries: summarize(refreshQueries),
      }
    }
    progress('refresh phase finished')
    report.finalRssMiB = await rssMiB(server.pid)
  } finally {
    server.kill()
    await server.exited
    await rm(workDir, { recursive: true, force: true })
  }
  const json = JSON.stringify(report, null, 2)
  if (output) await writeFile(output, json)
  console.log(json)
}

await main()
// Exit explicitly: a probe loop whose timer never fires must not keep the
// process alive after the report is written.
process.exit(0)
