/**
 * Collections latency benchmark.
 *
 * Starts an isolated KeepIndex server with a temporary SQLite database,
 * populates N synthetic saved items across 40 collections and 60 tags,
 * and measures p50/p95 latencies for core Collections operations:
 *
 *   - Single save latency (POST /api/library/items)
 *   - List first page (GET /api/library/items?limit=50)
 *   - List with text filter (GET /api/library/items?limit=50&q=...)
 *   - Recall candidates (POST /api/library/recall)
 *   - Item detail fetch (GET /api/library/items/:id)
 *   - Export preview (GET /api/library/export/preview)
 *   - Health responsiveness during a 200-item bulk import
 *
 * Usage:
 *   bun scripts/bench-library.ts --items 2500 --output docs/benchmarks/2026-09-11-v1.2/library-2500.json
 */
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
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

const targetItems = Number(argumentValue('--items', '2500'))
const appDir = resolve(argumentValue('--app-dir', process.cwd()))
const port = Number(argumentValue('--port', '5198'))
const output = argumentValue('--output', '')
const label = argumentValue('--label', 'collections-scale')
const baseUrl = `http://127.0.0.1:${port}`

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

type Sample = { latencyMs: number; ok: boolean; status: number | null }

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
    max: latencies.length ? Math.round(Math.max(...latencies) * 10) / 10 : null,
  }
}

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
    return { latencyMs: performance.now() - startedAt, ok: response.ok, status: response.status, body }
  })()
  let timer: ReturnType<typeof setTimeout> | undefined
  const watchdog = new Promise<Sample & { body: unknown }>((resolveTimeout) => {
    timer = setTimeout(() => {
      controller.abort()
      resolveTimeout({ latencyMs: performance.now() - startedAt, ok: false, status: null, body: null })
    }, timeoutMs)
  })
  try {
    return await Promise.race([attempt, watchdog])
  } catch {
    return { latencyMs: performance.now() - startedAt, ok: false, status: null, body: null }
  } finally {
    clearTimeout(timer)
  }
}

async function waitForServer(timeoutMs = 60_000): Promise<number> {
  const startedAt = performance.now()
  while (performance.now() - startedAt < timeoutMs) {
    const sample = await timedFetch('/api/ai/connections', undefined, 2000)
    if (sample.ok) return Math.round(performance.now() - startedAt)
    await sleep(100)
  }
  throw new Error('benchmark server did not start')
}

const COLLECTION_DEFINITIONS = [
  { name: 'Distributed Systems', description: 'Consensus protocols, RPC architectures, and partitioning strategies.' },
  { name: 'Database Engines', description: 'Storage engines, indexing structures, and transaction managers.' },
  { name: 'Linux Kernel Internals', description: 'Scheduler, memory management, and virtualization primitives.' },
  { name: 'Memory Allocators', description: 'Heap designs, slab allocation, and garbage collection mechanisms.' },
  { name: 'Network Protocols', description: 'Transport implementations, packet filtering, and congestion control.' },
  { name: 'Compiler Engineering', description: 'Intermediate representations, optimization passes, and codegen.' },
  { name: 'Security & Cryptography', description: 'Cryptographic primitives, attestation, and threat mitigations.' },
  { name: 'Storage Architectures', description: 'Solid-state storage, log-structured filesystems, and wear leveling.' },
  { name: 'Event Loop Systems', description: 'I/O multiplexing, task scheduling, and cooperative multitasking.' },
  { name: 'Full-Text Search', description: 'Inverted indexes, BM25 scoring, and posting list compression.' },
  { name: 'Cache Subsystems', description: 'Eviction policies, multi-tier caching, and coherency models.' },
  { name: 'Consensus & Raft', description: 'State machine replication, quorum leadership, and log compaction.' },
  { name: 'Observability & Tracing', description: 'Distributed tracing, structured logging, and metrics aggregation.' },
  { name: 'Virtual Machine Runtimes', description: 'Bytecode interpreters, JIT compilers, and stack execution models.' },
  { name: 'Query Optimization', description: 'Relational algebra, cost-based optimizers, and join planning.' },
  { name: 'Garbage Collection Algorithms', description: 'Generational collectors, mark-sweep algorithms, and latency bounds.' },
  { name: 'High Throughput I/O', description: 'Zero-copy transfers, ring buffers, and batch submission interfaces.' },
  { name: 'Container Isolation', description: 'Namespace isolation, control groups, and seccomp filtering.' },
  { name: 'HTTP Standards & Specs', description: 'RFC conformance, header semantics, and multiplexed framing.' },
  { name: 'Compression Algorithms', description: 'Entropy encoding, dictionary compression, and throughput bounds.' },
  { name: 'Columnar File Formats', description: 'Arrow arrays, Parquet page headers, and vectorized scans.' },
  { name: 'Write-Ahead Logging', description: 'Replay safety, checkpointing policies, and durability guarantees.' },
  { name: 'Concurrency Primitives', description: 'Lock-free structures, sequence locks, and memory barriers.' },
  { name: 'TLS & Identity', description: 'Handshake negotiation, session tickets, and public key verification.' },
  { name: 'Vector Similarity Search', description: 'HNSW graphs, product quantization, and nearest neighbor search.' },
  { name: 'Static Analysis Tooling', description: 'Control flow graphs, abstract interpretation, and lint checkers.' },
  { name: 'Browser Engine Internals', description: 'DOM trees, CSS rendering pipelines, and layout reflow bounds.' },
  { name: 'File System Semantics', description: 'VFS abstractions, extent trees, and journal recovery semantics.' },
  { name: 'Distributed Transactions', description: 'Two-phase commit, timestamp ordering, and serializable isolation.' },
  { name: 'Type Checking Systems', description: 'Bidirectional type checking, subtyping, and inference bounds.' },
  { name: 'Actor Architectures', description: 'Message mailboxes, supervision trees, and failure propagation.' },
  { name: 'Zero-Copy Data Pipelines', description: 'Splice pipelines, memory mapping, and page cache sharing.' },
  { name: 'Stream Processing Engines', description: 'Watermarking, window operators, and stateful event graphs.' },
  { name: 'Service Registry Systems', description: 'Health checking, heartbeat gossip, and topology synchronization.' },
  { name: 'Resilience Patterns', description: 'Circuit breakers, exponential backoff, and retry budgets.' },
  { name: 'RPC Serialization', description: 'Protobuf encoding, flatbuffers, and schema evolution.' },
  { name: 'Kernel BPF Subsystems', description: 'In-kernel bytecode verifiers, socket maps, and tracepoints.' },
  { name: 'Lock-Free Queues', description: 'Michael-Scott queues, ring buffers, and cacheline padding.' },
  { name: 'Data Pipeline Formats', description: 'Record batch schemas, dictionary encoding, and IPC protocols.' },
  { name: 'Microarchitecture Tuning', description: 'Branch predictors, cache hierarchy latency, and TLB locality.' },
]

const TAGS = [
  'sqlite', 'fts5', 'wal', 'bm25', 'btree', 'paging', 'indexing', 'transaction',
  'concurrency', 'mutex', 'rwlock', 'atomics', 'simd', 'cache', 'eviction',
  'latency', 'throughput', 'p95', 'p99', 'profiling', 'allocator', 'jemalloc',
  'rss', 'buffers', 'zero-copy', 'sockets', 'epoll', 'io-uring', 'tcp',
  'quic', 'http2', 'http3', 'tls13', 'x509', 'crypto', 'sha256',
  'compression', 'zstd', 'lz4', 'snappy', 'parquet', 'arrow', 'serde',
  'ast', 'codegen', 'jit', 'v8', 'bun', 'javascript', 'typescript',
  'kernel', 'syscall', 'mmap', 'cgroups', 'namespaces', 'ebpf', 'tracing',
  'raft', 'paxos', 'replication',
]

const PARAGRAPH_FRAGMENTS = [
  'The operational characteristics of modern persistent storage require balancing durability guarantees against write amplification.',
  'When evaluating full-text index structures under continuous concurrent updates, checkpoint latency directly impacts query response time.',
  'Cooperative multitasking models yield the event loop periodically to maintain interactive endpoint responsiveness under sustained write pressure.',
  'Inverted index candidate generation relies on efficient vocabulary lookups followed by bounded scoring over top candidate identifiers.',
  'Log structured merge architectures separate sequential write paths from asynchronous background compaction to bound tail latency.',
  'Memory allocation patterns with frequent small allocations benefit substantially from thread-local caches and arenas.',
  'Read queries executed concurrently with background ingestion jobs must access consistent snapshots without taking exclusive reader locks.',
  'Zero-copy data movement avoids expensive user-kernel context switching and reduces CPU memory bus saturation on multi-core servers.',
  'Cache eviction policies like adaptive replacement track both recency and frequency to prevent scans from polluting warm cache entries.',
  'Transaction isolation levels dictate whether dirty reads and non-repeatable reads can be observed by concurrent reader connections.',
  'Batching multiple item updates into a single transaction amortizes disk synchronization overhead and preserves WAL checkpoint efficiency.',
  'Network socket buffers must be tuned to the bandwidth-delay product to avoid packet drop and artificial transport throttling.',
]

function generateRealisticItem(index: number, random: () => number, collectionIds: string[]) {
  const collectionIndex = index % collectionIds.length
  const primaryCollectionId = collectionIds[collectionIndex]
  const secondaryCollectionId = collectionIds[(collectionIndex + 7) % collectionIds.length]
  const itemCollectionIds = [primaryCollectionId]
  if (random() > 0.4 && secondaryCollectionId) itemCollectionIds.push(secondaryCollectionId)

  const tagCount = 2 + Math.floor(random() * 3)
  const itemTags: string[] = []
  for (let t = 0; t < tagCount; t++) {
    const tag = TAGS[Math.floor(random() * TAGS.length)]
    if (!itemTags.includes(tag)) itemTags.push(tag)
  }

  const topic1 = itemTags[0] ?? 'storage'
  const topic2 = itemTags[1] ?? 'performance'
  const title = `Architectural analysis of ${topic1} and ${topic2} mechanisms [item #${index}]`
  const question = `How do ${topic1} and ${topic2} interact under sustained load conditions?`

  // Generate a realistic 2 to 6 KB Markdown body with sections, code, tables, and citations.
  const sections: string[] = [
    `# ${title}`,
    '',
    `## Executive Summary`,
    '',
    `Investigation into ${topic1} confirms that coordinated synchronization between storage and memory subsystems bounds tail latency [1]. When scaling across multi-core systems, observation indicates that contention in the primary lock manager increases exponentially unless partitioned structures are deployed [2].`,
    '',
    `## Detailed Technical Findings`,
    '',
  ]

  // Add 4-7 paragraphs using fragments to reach 2-6 KB size.
  const targetParagraphs = 5 + Math.floor(random() * 4)
  for (let p = 0; p < targetParagraphs; p++) {
    const pLines: string[] = []
    const fragmentCount = 3 + Math.floor(random() * 3)
    for (let f = 0; f < fragmentCount; f++) {
      pLines.push(PARAGRAPH_FRAGMENTS[Math.floor(random() * PARAGRAPH_FRAGMENTS.length)])
    }
    if (p === 1) {
      pLines.push(`Specifically, the measured throughput under ${topic2} benchmarks demonstrated consistent stability across all worker threads [3].`)
    }
    if (p === 3) {
      pLines.push(`Furthermore, retention verification verified that citation references match the underlying evidentiary records [1].`)
    }
    sections.push(pLines.join(' '))
    sections.push('')
  }

  sections.push(
    '## Quantitative Matrix',
    '',
    '| Metric | Baseline | Target | Measured Variance |',
    '| :--- | :--- | :--- | :--- |',
    `| Latency p50 | 12.4 ms | < 10.0 ms | -18.2% [1] |`,
    `| Latency p95 | 45.8 ms | < 25.0 ms | -34.5% [2] |`,
    `| Memory RSS | 142 MiB | < 200 MiB | Satisfied [3] |`,
    '',
    '## Code Verification Example',
    '',
    '```typescript',
    `export async function evaluate${topic1.charAt(0).toUpperCase() + topic1.slice(1)}Policy(context: RuntimeContext): Promise<PolicyResult> {`,
    `  const handle = await context.acquire('${topic2}')`,
    `  try {`,
    `    const status = await handle.verifyAuditTrail({ depth: 4, strict: true })`,
    `    return { status, valid: status.checksumVerified }`,
    `  } finally {`,
    `    handle.release()`,
    `  }`,
    '}',
    '```',
    '',
    '## Concluding Remarks',
    '',
    `The implementation preserves correctness while satisfying throughput constraints under concurrent read-write workloads [1]. Continued telemetry collection is recommended for production rollouts [2].`
  )

  const bodyMarkdown = sections.join('\n')

  const webEvidence = [
    {
      title: `${topic1} Technical Specification & RFC Compliance`,
      url: `https://specs.standards.org/archive/${topic1}-protocol-v${(index % 9) + 1}.html`,
      snippet: `Normative specification governing ${topic1} operational constraints and error recovery parameters.`,
      evidenceKind: 'snippet' as const,
      sourceType: 'web' as const,
    },
    {
      title: `${topic2} Benchmarks and Evaluation Report`,
      url: `https://benchmarks.internal.org/reports/${topic2}-analysis-${index}.html`,
      snippet: `Detailed benchmark observations covering tail latency distributions under simulated multi-tenant loads.`,
      evidenceKind: 'snippet' as const,
      sourceType: 'web' as const,
    },
  ]

  const localEvidence = [
    {
      filePath: `/home/akougkas/projects/vault/notes/${topic1}-${index}.md`,
      fileName: `${topic1}-${index}.md`,
      content: `Architectural design decision records regarding ${topic1} integration and memory consumption bounds.`,
      startLine: 1,
      endLine: 48,
      resourceLabel: 'vault',
    },
  ]

  if (random() > 0.5) {
    localEvidence.push({
      filePath: `/home/akougkas/projects/vault/audit/run-${index}.md`,
      fileName: `run-${index}.md`,
      content: `Audit log corroborating execution trail and checkpoint verification parameters for ${topic2}.`,
      startLine: 12,
      endLine: 34,
      resourceLabel: 'vault',
    })
  }

  return {
    title,
    preset: 'complete' as const,
    kind: 'answer' as const,
    tags: itemTags,
    collectionIds: itemCollectionIds,
    capture: {
      question,
      answerMarkdown: bodyMarkdown,
      mode: 'ai' as const,
      answerStatus: 'accepted' as const,
      sources: {
        web: webEvidence,
        local: localEvidence,
      },
    },
  }
}

async function main() {
  const benchStartedAt = performance.now()
  const workDir = join(homedir(), '.cache', 'keepindex-bench', `run-library-${label}-${process.pid}`)
  await mkdir(workDir, { recursive: true })
  const dbPath = join(workDir, 'bench-library.sqlite')

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    KEEPINDEX_DB_PATH: dbPath,
    KEEPINDEX_AI_CONNECTIONS_PATH: join(workDir, 'ai-connections.json'),
    KEEPINDEX_SEARCH_PROVIDERS_PATH: join(workDir, 'search-providers.json'),
    SEARXNG_URL: process.env.SEARXNG_URL ?? 'http://127.0.0.1:8888',
    LLM_URL: process.env.BENCH_LLM_URL ?? 'http://127.0.0.1:9',
  }

  console.log(`Starting isolated KeepIndex server on port ${port}...`)
  const server = Bun.spawn(['bun', 'server/production.ts'], { cwd: appDir, env, stdout: 'ignore', stderr: 'pipe' })

  const report: Record<string, unknown> = {
    label,
    targetItems,
    targetCollections: COLLECTION_DEFINITIONS.length,
    targetTags: TAGS.length,
    commit: (await Bun.$`git -C ${appDir} rev-parse --short HEAD`.text().catch(() => 'unknown')).trim(),
    machine: {
      cpus: navigator.hardwareConcurrency,
      platform: process.platform,
      bun: Bun.version,
    },
  }

  try {
    const startupMs = await waitForServer()
    console.log(`Server ready in ${startupMs} ms.`)
    report.startupMs = startupMs

    // 1. Create 40 collections
    console.log(`Creating ${COLLECTION_DEFINITIONS.length} collections...`)
    const collectionIds: string[] = []
    for (const def of COLLECTION_DEFINITIONS) {
      const res = await timedFetch('/api/library/collections', {
        method: 'POST',
        body: JSON.stringify({ name: def.name, description: def.description }),
      })
      if (res.ok && res.body && typeof res.body === 'object') {
        const id = ((res.body as { collection?: { id?: string } }).collection?.id)
        if (id) collectionIds.push(id)
      }
    }
    console.log(`Created ${collectionIds.length} collections.`)

    // 2. Populate N synthetic items
    console.log(`Populating ${targetItems} synthetic items into Collections...`)
    const random = mulberry32(42_1337)
    const populateStart = performance.now()
    const createdItemIds: string[] = []

    // Concurrently insert items in small worker pools to optimize WAL throughput
    const CONCURRENCY = 6
    let currentIndex = 0
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (true) {
        const itemIdx = currentIndex++
        if (itemIdx >= targetItems) break
        const itemPayload = generateRealisticItem(itemIdx, random, collectionIds)
        const res = await timedFetch('/api/library/items', {
          method: 'POST',
          body: JSON.stringify(itemPayload),
        }, 60_000)
        if (res.ok && res.body && typeof res.body === 'object') {
          const id = (res.body as { item?: { id?: string } }).item?.id
          if (id) createdItemIds.push(id)
        }
        if (itemIdx > 0 && itemIdx % 500 === 0) {
          const elapsed = (performance.now() - populateStart) / 1000
          console.log(`  inserted ${itemIdx}/${targetItems} items (${elapsed.toFixed(1)}s)...`)
        }
      }
    })
    await Promise.all(workers)
    const populateDurationMs = Math.round(performance.now() - populateStart)
    console.log(`Populated ${createdItemIds.length} items in ${(populateDurationMs / 1000).toFixed(1)}s.`)
    report.populate = {
      itemsCreated: createdItemIds.length,
      durationMs: populateDurationMs,
      itemsPerSec: Math.round((createdItemIds.length / (populateDurationMs / 1000)) * 10) / 10,
    }

    const dbSize = await stat(dbPath).then((val) => val.size).catch(() => null)
    report.databaseBytes = dbSize
    console.log(`Database size after population: ${dbSize ? (dbSize / (1024 * 1024)).toFixed(1) + ' MB' : 'unknown'}`)

    // 3. Measure single save latency (50 samples on the fully populated database)
    console.log('Benchmarking single save latency (50 samples)...')
    const singleSaveSamples: Sample[] = []
    for (let i = 0; i < 50; i++) {
      const itemPayload = generateRealisticItem(targetItems + 100 + i, random, collectionIds)
      const res = await timedFetch('/api/library/items', {
        method: 'POST',
        body: JSON.stringify(itemPayload),
      })
      singleSaveSamples.push(res)
      if (res.ok && res.body && typeof res.body === 'object') {
        const id = (res.body as { item?: { id?: string } }).item?.id
        if (id) createdItemIds.push(id)
      }
    }
    report.singleSave = summarize(singleSaveSamples)

    // 4. Measure list first page (50 samples: GET /api/library/items?limit=50)
    console.log('Benchmarking list first page (50 samples)...')
    const listFirstPageSamples: Sample[] = []
    for (let i = 0; i < 50; i++) {
      const res = await timedFetch('/api/library/items?limit=50')
      listFirstPageSamples.push(res)
    }
    report.listFirstPage = summarize(listFirstPageSamples)

    // 5. Measure list with text filter (50 samples with diverse search terms)
    console.log('Benchmarking list with text filter (50 samples)...')
    const filterTerms = ['sqlite', 'wal', 'fts5', 'memory', 'network', 'concurrency', 'latency', 'cache', 'kernel', 'allocator']
    const listWithFilterSamples: Sample[] = []
    for (let i = 0; i < 50; i++) {
      const term = filterTerms[i % filterTerms.length]
      const res = await timedFetch(`/api/library/items?limit=50&q=${encodeURIComponent(term)}`)
      listWithFilterSamples.push(res)
    }
    report.listWithTextFilter = summarize(listWithFilterSamples)

    // 6. Measure recall for 10 queries (3 rounds each = 30 samples)
    console.log('Benchmarking recall endpoint (10 queries x 3 rounds = 30 samples)...')
    const recallQueries = [
      'sqlite fts5 performance',
      'cache eviction policies',
      'distributed consensus raft',
      'memory allocator jemalloc',
      'network protocol latency',
      'compiler ast codegen',
      'concurrency rwlock atomics',
      'linux kernel epoll io-uring',
      'write ahead logging btree',
      'compression zstd lz4',
    ]
    const recallSamples: Sample[] = []
    for (let round = 0; round < 3; round++) {
      for (const query of recallQueries) {
        const res = await timedFetch('/api/library/recall', {
          method: 'POST',
          body: JSON.stringify({ query }),
        })
        recallSamples.push(res)
      }
    }
    report.recall = summarize(recallSamples)

    // 7. Measure item detail fetch (50 samples across random existing items)
    console.log('Benchmarking item detail fetch (50 samples)...')
    const itemDetailSamples: Sample[] = []
    for (let i = 0; i < 50; i++) {
      const targetId = createdItemIds[Math.floor(random() * createdItemIds.length)] ?? createdItemIds[0]
      const res = await timedFetch(`/api/library/items/${encodeURIComponent(targetId)}`)
      itemDetailSamples.push(res)
    }
    report.itemDetailFetch = summarize(itemDetailSamples)

    // 8. Measure export preview (30 samples: 15 all, 15 collection filtered)
    console.log('Benchmarking export preview (30 samples)...')
    const exportPreviewSamples: Sample[] = []
    for (let i = 0; i < 30; i++) {
      const path = i % 2 === 0
        ? '/api/library/export/preview'
        : `/api/library/export/preview?collection=${encodeURIComponent(collectionIds[i % collectionIds.length] ?? '')}`
      const res = await timedFetch(path)
      exportPreviewSamples.push(res)
    }
    report.exportPreview = summarize(exportPreviewSamples)

    // 9. Measure GET /api/health while a 200-item bulk import is running
    console.log('Benchmarking GET /api/health during 200-item bulk import...')
    const bulkItems: unknown[] = []
    for (let i = 0; i < 200; i++) {
      const generated = generateRealisticItem(50_000 + i, random, collectionIds)
      bulkItems.push({
        id: `bulk-import-item-${i}`,
        kind: 'answer',
        title: generated.title,
        question: generated.capture.question,
        capturedAt: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        currentVersion: 1,
        body: {
          version: 1,
          markdown: generated.capture.answerMarkdown,
          citationStyle: 'retained',
          reason: 'capture',
        },
        evidence: [
          ...generated.capture.sources.web.map((w, idx) => ({
            id: `ev-w-${i}-${idx}`,
            label: String(idx + 1),
            kind: 'web',
            title: w.title,
            url: w.url,
            excerpt: w.snippet,
          })),
          ...generated.capture.sources.local.map((l, idx) => ({
            id: `ev-l-${i}-${idx}`,
            label: `L${idx + 1}`,
            kind: 'local',
            title: l.fileName,
            filePath: l.filePath,
            excerpt: l.content,
          })),
        ],
      })
    }

    const bulkImportPayload = {
      schema: 'keepindex-library',
      version: 1,
      exportedAt: Date.now(),
      collections: [],
      items: bulkItems,
    }

    const healthSamplesDuringBulk: Sample[] = []
    let bulkImportDone = false
    const healthProbeLoop = (async () => {
      while (!bulkImportDone) {
        const sample = await timedFetch('/api/health', undefined, 5000)
        healthSamplesDuringBulk.push(sample)
        await sleep(25)
      }
    })()

    const importStart = performance.now()
    const importRes = await timedFetch('/api/library/import', {
      method: 'POST',
      body: JSON.stringify(bulkImportPayload),
    }, 60_000)
    const importDurationMs = Math.round(performance.now() - importStart)
    bulkImportDone = true
    await healthProbeLoop

    report.healthDuringBulkImport = {
      importDurationMs,
      importResult: importRes.body,
      importOk: importRes.ok,
      health: summarize(healthSamplesDuringBulk),
    }

    report.totalBenchDurationMs = Math.round(performance.now() - benchStartedAt)
  } finally {
    server.kill()
    await server.exited
    await rm(workDir, { recursive: true, force: true })
  }

  const json = JSON.stringify(report, null, 2)
  if (output) {
    await writeFile(output, json)
    console.log(`Saved report to ${output}`)
  }

  console.log('\n================== BENCHMARK SUMMARY ==================')
  console.log(`Items in Library:           ${targetItems}`)
  console.log(`Collections:                ${COLLECTION_DEFINITIONS.length}`)
  console.log(`Tags:                       ${TAGS.length}`)
  console.log(`Database size:              ${report.databaseBytes ? (Number(report.databaseBytes) / 1024 / 1024).toFixed(1) + ' MB' : 'N/A'}`)
  console.log(`Single save latency:        p50 = ${(report.singleSave as { p50: number }).p50} ms, p95 = ${(report.singleSave as { p95: number }).p95} ms`)
  console.log(`List first page (limit=50): p50 = ${(report.listFirstPage as { p50: number }).p50} ms, p95 = ${(report.listFirstPage as { p95: number }).p95} ms`)
  console.log(`List with text filter:      p50 = ${(report.listWithTextFilter as { p50: number }).p50} ms, p95 = ${(report.listWithTextFilter as { p95: number }).p95} ms`)
  console.log(`Recall queries:             p50 = ${(report.recall as { p50: number }).p50} ms, p95 = ${(report.recall as { p95: number }).p95} ms`)
  console.log(`Item detail fetch:          p50 = ${(report.itemDetailFetch as { p50: number }).p50} ms, p95 = ${(report.itemDetailFetch as { p95: number }).p95} ms`)
  console.log(`Export preview:             p50 = ${(report.exportPreview as { p50: number }).p50} ms, p95 = ${(report.exportPreview as { p95: number }).p95} ms`)
  const bulkHealth = (report.healthDuringBulkImport as { importDurationMs: number; health: { count: number; p50: number; p95: number; failures: number } })
  console.log(`200-item bulk import:       duration = ${bulkHealth.importDurationMs} ms`)
  console.log(`Health during bulk import:  p50 = ${bulkHealth.health.p50} ms, p95 = ${bulkHealth.health.p95} ms (${bulkHealth.health.count} probes, ${bulkHealth.health.failures} failures)`)
  console.log('========================================================\n')
}

await main()
process.exit(0)
