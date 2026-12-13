import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CORRECTNESS_CORPUS, type CorrectnessCorpusCase } from '../server/correctness-corpus'
import { streamFailure } from './corpus-stream-error'
import { recordFetchFailure } from './corpus-record-error'
import {
  gradeAnswer,
  gradeRetrieval,
  isInsideDirectory,
  resolveRealTarget,
  tallyRetrieval,
  toCorpusPack,
  type CorpusSourcePack,
} from '../server/correctness-corpus-grading'
import { readKeepIndexEnvironment } from '../server/environment'
import { readJsonSse, type JsonSseEvent } from '../src/lib/sse'

type QueryRecord = {
  requestId: string
  outcome: string
  answerText: string
  sourcePack: CorpusSourcePack
  citationIds: string[]
  grounding: {
    status: string
    citationCoveragePct: number
    invalidCitations: string[]
  } | null
  retrievalDiagnostics: {
    web?: { provider?: string; selectedCount?: number }
    local?: { provider?: string; selectedCount?: number }
  } | null
  timings: { endToEndMs: number | null }
  error: string | null
}

type CorpusEvent = JsonSseEvent<string, unknown>

type CaseResult = {
  id: string
  category: string
  mode: string
  requestId: string
  passed: boolean
  failures: string[]
  retrievalFailures: string[]
  outcome: string
  elapsedMs: number
  webSources: number
  localSources: number
  citationCoveragePct: number | null
  groundingStatus: string | null
  engineWebProvider: string | null
  localProvider: string | null
  eventTypes: string[]
}

type SavedPack = {
  id: string
  requestId: string
  savedAt: string
  retrievalOnly: boolean
  planDependent: boolean
  pack: CorpusSourcePack
  retrievalDiagnostics: unknown
}

function argumentValue(name: string): string | null {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] ?? null : null
}

const repositoryRoot = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
const baseUrl = (
  argumentValue('--base-url') ?? readKeepIndexEnvironment('URL') ?? 'http://127.0.0.1:5173'
).replace(/\/$/, '')
const model = argumentValue('--model') ?? readKeepIndexEnvironment('CORPUS_MODEL') ?? ''
const selectedCase = argumentValue('--case')
const jsonOutput = process.argv.includes('--json')
const listOnly = process.argv.includes('--list')
// Retrieval only: stop each stream at its source pack, before synthesis.
const retrievalOnly = process.argv.includes('--retrieval-only')
const savePacksDir = argumentValue('--save-packs')
const replayDir = argumentValue('--replay')
const repeat = Math.max(1, Math.min(20, Number(argumentValue('--repeat') ?? '1') || 1))
// Repeated runs burst into public search engines; a pause between runs keeps
// one session from getting every working engine suspended.
const pauseMs = Math.max(0, Math.min(600_000, Number(argumentValue('--pause-ms') ?? (repeat > 1 ? '30000' : '0')) || 0))

function requireOutsideRepository(directory: string): string {
  const absolute = resolve(directory)
  // A symlink must not route private packs back into the repository.
  if (isInsideDirectory(resolveRealTarget(absolute, realpathSync, existsSync), repositoryRoot)) {
    console.error(`Saved packs contain private local excerpts; choose a directory outside ${repositoryRoot}.`)
    process.exit(2)
  }
  return absolute
}


async function runCase(entry: CorrectnessCorpusCase): Promise<{ result: CaseResult; saved: SavedPack }> {
  const requestId = `corpus-${entry.id}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
  const eventTypes = new Set<string>()
  let planCount: number | null = null
  let streamedPack: CorpusSourcePack | null = null
  let streamError: string | null = null
  const startedAt = Date.now()
  const controller = new AbortController()
  const signal = AbortSignal.any([AbortSignal.timeout(entry.timeoutMs), controller.signal])
  const response = await fetch(`${baseUrl}${entry.mode === 'research' ? '/api/research' : '/api/ask'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: entry.query, focus: 'all', requestId, ...(model ? { model } : {}) }),
    signal,
  })
  if (!response.ok || !response.body) throw new Error(`${entry.id}: HTTP ${response.status}`)

  try {
    await readJsonSse<CorpusEvent>(response.body, {
      signal,
      onEvent: (event) => {
        if (event.requestId && event.requestId !== requestId) return
        eventTypes.add(event.type)
        if (event.type === 'error' && streamError == null) streamError = typeof event.data === 'string' ? event.data : JSON.stringify(event.data)
        if (event.type === 'plan' && event.data && typeof event.data === 'object') {
          const subQuestions = (event.data as { subQuestions?: unknown }).subQuestions
          if (Array.isArray(subQuestions)) planCount = subQuestions.length
        }
        if (event.type === 'sources') {
          streamedPack = toCorpusPack(event.data)
          if (retrievalOnly) controller.abort()
        }
      },
    })
  } catch (error) {
    if (!(retrievalOnly && controller.signal.aborted)) {
      throw streamFailure(entry.id, streamError, error)
    }
  }

  if (retrievalOnly) {
    if (!streamedPack) {
      throw new Error(`${entry.id}: stream ended before its source pack${streamError ? ` (server: ${streamError})` : ''}`)
    }
    const pack: CorpusSourcePack = streamedPack
    const retrievalFailures = gradeRetrieval(entry.expectations, pack)
    return {
      result: {
        id: entry.id, category: entry.category, mode: entry.mode, requestId,
        passed: retrievalFailures.length === 0, failures: retrievalFailures, retrievalFailures,
        outcome: 'retrieval-only', elapsedMs: Date.now() - startedAt,
        webSources: pack.web.length, localSources: pack.local.length,
        citationCoveragePct: null, groundingStatus: null, engineWebProvider: null, localProvider: null,
        eventTypes: [...eventTypes],
      },
      saved: { id: entry.id, requestId, savedAt: new Date().toISOString(), retrievalOnly: true, planDependent: entry.mode === 'research', pack, retrievalDiagnostics: null },
    }
  }

  const recordResponse = await fetch(`${baseUrl}/api/queries/${encodeURIComponent(requestId)}`)
  if (!recordResponse.ok) throw new Error(recordFetchFailure(entry.id, recordResponse.status, streamError))
  const payload = await recordResponse.json() as { record: QueryRecord }
  const record = payload.record
  const pack = toCorpusPack(record.sourcePack)
  const retrievalFailures = gradeRetrieval(entry.expectations, pack)
  const failures = [...retrievalFailures, ...gradeAnswer(entry.expectations, record, eventTypes, planCount)]
  return {
    result: {
      id: entry.id,
      category: entry.category,
      mode: entry.mode,
      requestId,
      passed: failures.length === 0,
      failures,
      retrievalFailures,
      outcome: record.outcome,
      elapsedMs: record.timings.endToEndMs ?? Date.now() - startedAt,
      webSources: pack.web.length,
      localSources: pack.local.length,
      citationCoveragePct: record.grounding?.citationCoveragePct ?? null,
      groundingStatus: record.grounding?.status ?? null,
      engineWebProvider: record.retrievalDiagnostics?.web?.provider ?? null,
      localProvider: record.retrievalDiagnostics?.local?.provider ?? null,
      eventTypes: [...eventTypes],
    },
    saved: { id: entry.id, requestId, savedAt: new Date().toISOString(), retrievalOnly: false, planDependent: entry.mode === 'research', pack, retrievalDiagnostics: record.retrievalDiagnostics },
  }
}

function harnessError(entry: CorrectnessCorpusCase, error: unknown, elapsedMs: number): CaseResult {
  return {
    id: entry.id,
    category: entry.category,
    mode: entry.mode,
    requestId: '',
    passed: false,
    failures: [error instanceof Error ? error.message : String(error)],
    // A run that never produced a pack counts as a retrieval failure in tallies.
    retrievalFailures: [`harness error: ${error instanceof Error ? error.message : String(error)}`],
    outcome: 'harness-error',
    // A case that failed after waiting still cost that time; report it.
    elapsedMs,
    webSources: 0,
    localSources: 0,
    citationCoveragePct: null,
    groundingStatus: null,
    engineWebProvider: null,
    localProvider: null,
    eventTypes: [],
  }
}

function savedPackFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return savedPackFiles(path)
    return name.endsWith('.json') ? [path] : []
  })
}

function printTally(entries: Array<{ id: string; failures: string[] }>, label: string): void {
  const tally = tallyRetrieval(entries)
  if (jsonOutput) {
    console.log(JSON.stringify({ label, tally }, null, 2))
    return
  }
  console.log(label)
  for (const [id, row] of Object.entries(tally)) {
    console.log(`${row.passed}/${row.runs} ${id}`)
    for (const [kind, count] of Object.entries(row.failures)) console.log(`  ${count}× ${kind}`)
  }
}

if (listOnly) {
  for (const entry of CORRECTNESS_CORPUS) console.log(`${entry.id}\t${entry.category}\t${entry.mode}\t${entry.query}`)
  process.exit(0)
}

const cases = selectedCase
  ? CORRECTNESS_CORPUS.filter((entry) => entry.id === selectedCase)
  : [...CORRECTNESS_CORPUS]
if (cases.length === 0) throw new Error(`Unknown corpus case: ${selectedCase}`)

if (replayDir) {
  // Re-score saved packs against the current retrieval expectations.
  const byId = new Map(CORRECTNESS_CORPUS.map((entry) => [entry.id, entry]))
  const entries = savedPackFiles(requireOutsideRepository(replayDir)).flatMap((path) => {
    const saved = JSON.parse(readFileSync(path, 'utf8')) as SavedPack
    const entry = byId.get(saved.id)
    if (!entry || !cases.includes(entry)) return []
    return [{ id: saved.id, failures: gradeRetrieval(entry.expectations, saved.pack) }]
  })
  if (entries.length === 0) {
    console.error(`No saved packs for the selected case(s) under ${replayDir}.`)
    process.exit(1)
  }
  printTally(entries, `Retrieval replay · ${entries.length} saved packs`)
  if (entries.some((entry) => entry.failures.length > 0)) process.exitCode = 1
} else {
  const saveRoot = savePacksDir ? requireOutsideRepository(savePacksDir) : null
  const allResults: CaseResult[] = []
  const runs: Array<{ run: number; results: CaseResult[] }> = []
  for (let run = 1; run <= repeat; run += 1) {
    if (run > 1 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs))
    const runDir = saveRoot ? join(saveRoot, `${new Date().toISOString().replace(/[:.]/g, '-')}-run${run}`) : null
    if (runDir) mkdirSync(runDir, { recursive: true, mode: 0o700 })
    const results: CaseResult[] = []
    for (const entry of cases) {
      const caseStartedAt = Date.now()
      try {
        const { result, saved } = await runCase(entry)
        results.push(result)
        if (runDir) writeFileSync(join(runDir, `${entry.id}.json`), JSON.stringify(saved, null, 2), { mode: 0o600 })
      } catch (error) {
        results.push(harnessError(entry, error, Date.now() - caseStartedAt))
      }
    }
    allResults.push(...results)

    runs.push({ run, results })
    if (!jsonOutput) {
      console.log(`KeepIndex correctness corpus · model=${model} · ${baseUrl}${retrievalOnly ? ' · retrieval only' : ''}${repeat > 1 ? ` · run ${run}/${repeat}` : ''}`)
      for (const result of results) {
        const status = result.passed ? 'PASS' : 'FAIL'
        const coverage = result.citationCoveragePct == null ? '-' : `${result.citationCoveragePct}%`
        console.log(`${status} ${result.id} · ${(result.elapsedMs / 1000).toFixed(1)}s · web=${result.webSources} local=${result.localSources} · grounding=${result.groundingStatus ?? '-'} ${coverage}`)
        for (const failure of result.failures) console.log(`  - ${failure}`)
      }
      console.log(`${results.filter((result) => result.passed).length}/${results.length} cases passed`)
    }
  }
  const retrievalEntries = allResults.map((result) => ({ id: result.id, failures: result.retrievalFailures }))
  if (jsonOutput) {
    // One document per invocation, so --repeat output stays parseable.
    const base = { baseUrl, model, asOf: CORRECTNESS_CORPUS[0]?.asOf, retrievalOnly }
    console.log(JSON.stringify(repeat > 1
      ? { ...base, runs, retrievalTally: tallyRetrieval(retrievalEntries) }
      : { ...base, results: runs[0]?.results ?? [] }, null, 2))
  } else if (repeat > 1) {
    printTally(retrievalEntries, `Retrieval across ${repeat} runs`)
  }
  if (allResults.some((result) => !result.passed)) process.exitCode = 1
}
