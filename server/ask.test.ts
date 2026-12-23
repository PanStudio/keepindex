import { afterEach, describe, expect, it } from 'bun:test'
import app, { __test__ } from './index'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  __test__.setKnowledgeIndex([])
})

describe('grounded answer degradation', () => {
  it('lets local-only evidence fill the shared prompt budget beyond the old local quota', async () => {
    const independentDimensions = [
      'reader snapshots remain stable while writers append fresh frames',
      'writer lock handoff controls transaction serialization under load',
      'passive mode yields whenever an active reader pins an older frame',
      'full mode waits for busy handlers before copying committed pages',
      'restart mode also prevents new writers before resetting the log',
      'truncate mode releases disk space after a successful reset cycle',
      'automatic thresholds trade larger logs for less frequent copy work',
      'manual scheduling moves maintenance away from latency critical traffic',
      'long lived readers can delay recycling without blocking new appends',
      'synchronous settings change durability cost during frame publication',
      'single writer semantics still allow many concurrent snapshot readers',
      'busy timeouts bound how long maintenance waits for competing activity',
      'page cache pressure changes the practical cadence of maintenance work',
      'replication tooling must preserve ordering around committed frame marks',
      'crash recovery validates checksums before replaying the durable log',
    ]
    __test__.setKnowledgeIndex(independentDimensions.map((dimension, index) => ({
      id: `vault:${index}`,
      filePath: `/home/user/vault/wal-note-${index}.md`,
      fileName: `wal-note-${index}.md`,
      content: `SQLite WAL checkpoint concurrency evidence: ${dimension}.`,
      startLine: index + 1,
      endLine: index + 1,
    })))

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({ error: 'web disabled' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"Local evidence is available [L1]."}}]}\n\n' +
          'data: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const requestId = `local-budget-${crypto.randomUUID()}`
    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'SQLite WAL checkpoint concurrency evidence',
        requestId,
      }),
    })
    const stream = await response.text()
    const sourceLine = stream
      .split('\n')
      .find((line) => line.includes('"type":"sources"'))
    const sourceEvent = JSON.parse(sourceLine!.slice('data: '.length)) as {
      data: { web: unknown[]; local: unknown[] }
    }

    expect(response.status).toBe(200)
    expect(sourceEvent.data.web).toEqual([])
    expect(sourceEvent.data.local).toHaveLength(12)
    expect(stream).toContain('"type":"done"')

    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: {
        retrievalDiagnostics: {
          strategy: string
          web: { provider: string; state: string; selectedCount: number }
          local: {
            provider: string
            state: string
            rawCandidateCount: number
            usableCandidateCount: number
            selectedCount: number
          }
          fallbackAttempted: boolean
        }
      }
    }
    expect(record.retrievalDiagnostics).toMatchObject({
      strategy: 'weighted-rrf-v1',
      web: { provider: 'searxng', state: 'error', selectedCount: 0 },
      local: {
        provider: 'local-hybrid-bm25',
        state: 'ok',
        rawCandidateCount: 15,
        usableCandidateCount: 15,
        selectedCount: 12,
      },
      fallbackAttempted: true,
    })
  })

  it('answers from matching vault evidence when web search is unavailable', async () => {
    __test__.setKnowledgeIndex([{
      id: 'vault:1',
      filePath: '/home/user/vault/sqlite-wal.md',
      fileName: 'sqlite-wal.md',
      content: 'SQLite WAL checkpoints copy completed frames from the write-ahead log back into the main database file.',
      startLine: 10,
      endLine: 10,
    }])

    let synthesisPrompt = ''
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

      if (url.includes('/search?')) {
        return new Response(JSON.stringify({ error: 'search offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      if (url.includes('/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>
        }
        synthesisPrompt = body.messages?.map((message) => message.content ?? '').join('\n') ?? ''
        return new Response(
          [
            'data: {"choices":[{"delta":{"content":"A checkpoint copies completed WAL frames back into the main database [L1]."}}]}',
            '',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }

      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'How do SQLite WAL checkpoints work?',
        requestId: `offline-vault-test-${crypto.randomUUID()}`,
      }),
    })
    const stream = await response.text()
    const events = stream
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as {
        type: string
        data?: { web?: unknown[]; local?: unknown[]; status?: string }
      })

    expect(response.status).toBe(200)
    expect(events.some((event) => event.type === 'error')).toBe(false)
    const sources = events.find((event) => event.type === 'sources')
    expect(sources?.data?.web).toEqual([])
    expect(sources?.data?.local).toHaveLength(1)
    expect(synthesisPrompt).toContain('SQLite WAL checkpoints copy completed frames')
    expect(stream).toContain('[L1]')
    expect(events.find((event) => event.type === 'quality')?.data?.status).toBe('strong')
    expect(events.some((event) => event.type === 'done')).toBe(true)
  }, 10_000)

  it('does not spend another model call when deterministic citation cleanup cannot safely repair the draft', async () => {
    __test__.setKnowledgeIndex([{
      id: 'vault:repair',
      filePath: '/home/user/vault/citation-repair.md',
      fileName: 'citation-repair.md',
      content: 'The documented scheduler uses a bounded queue and applies backpressure when the queue is full.',
      startLine: 1,
      endLine: 1,
    }])

    let llmCalls = 0
    let citationRepairPrompt = ''
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({ error: 'search offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/v1/chat/completions')) {
        llmCalls += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          stream?: boolean
          messages?: Array<{ role?: string; content?: string }>
        }
        if (body.stream === false) {
          citationRepairPrompt = body.messages?.find((message) => message.role === 'system')?.content ?? ''
          return Response.json({
            choices: [{ message: { content:
              'The documented scheduler uses a bounded queue [L1]. Backpressure is applied whenever that queue becomes full [L1].' } }],
          })
        }
        return new Response(
          'data: {"choices":[{"delta":{"content":"The documented scheduler uses a bounded queue without citation. Backpressure is applied whenever that queue becomes full [L1]."}}]}\n\n' +
          'data: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const requestId = `citation-repair-${crypto.randomUUID()}`
    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'How does the documented scheduler handle a full queue?', requestId }),
    })
    const stream = await response.text()
    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: { answerText: string; grounding: { citationCoveragePct: number } }
    }

    expect(llmCalls).toBe(1)
    expect(citationRepairPrompt).toBe('')
    expect(stream).toContain('"type":"answer_replace","data":""')
    expect(record.answerText).toContain('bounded queue without citation')
    expect(record.grounding.citationCoveragePct).toBe(50)
  })

  it('never runs repeated model repair passes for a weak draft', async () => {
    __test__.setKnowledgeIndex([{
      id: 'vault:two-pass-repair',
      filePath: '/home/user/vault/two-pass-citation-repair.md',
      fileName: 'two-pass-citation-repair.md',
      content: [
        'The documented scheduler uses a bounded queue for every submitted job.',
        'Workers apply backpressure whenever the bounded queue reaches its configured limit.',
        'The dispatcher resumes accepting work after queue capacity becomes available again.',
      ].join(' '),
      startLine: 1,
      endLine: 3,
    }])

    const firstPass = [
      'The documented scheduler uses a bounded queue for every submitted job [L1].',
      'Workers apply backpressure whenever the bounded queue reaches its configured limit [L1].',
      'The dispatcher resumes accepting work after queue capacity becomes available again.',
    ].join(' ')
    const secondPass = [
      'The documented scheduler uses a bounded queue for every submitted job [L1].',
      'Workers apply backpressure whenever the bounded queue reaches its configured limit [L1].',
      'Unknown: The dispatcher resumes accepting work after queue capacity becomes available again.',
    ].join(' ')
    let llmCalls = 0
    let repairCalls = 0
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({ error: 'search offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/v1/chat/completions')) {
        llmCalls += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean }
        if (body.stream === false) {
          repairCalls += 1
          return Response.json({
            choices: [{ message: { content: repairCalls === 1 ? firstPass : secondPass } }],
          })
        }
        const draft = [
          'The documented scheduler uses a bounded queue for every submitted job.',
          'Workers apply backpressure whenever the bounded queue reaches its configured limit [L1].',
          'The dispatcher resumes accepting work after queue capacity becomes available again.',
        ].join(' ')
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: draft } }] })}\n\n` +
          'data: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const requestId = `two-pass-citation-repair-${crypto.randomUUID()}`
    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'How does the documented scheduler handle a full bounded queue?',
        requestId,
      }),
    })
    const stream = await response.text()
    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: { answerText: string; grounding: { citationCoveragePct: number } }
    }

    expect(llmCalls).toBe(1)
    expect(repairCalls).toBe(0)
    expect(stream).toContain('"type":"answer_replace","data":""')
    expect(record.answerText).not.toBe(firstPass)
    expect(record.answerText).not.toBe(secondPass)
    expect(record.grounding.citationCoveragePct).toBeLessThan(80)
  })

  it('does not invoke model cleanup for scope-marker mistakes', async () => {
    __test__.setKnowledgeIndex([{
      id: 'vault:cleanup-retry',
      filePath: '/home/user/vault/cleanup-retry.md',
      fileName: 'cleanup-retry.md',
      content: 'The documented scheduler uses a bounded queue for every submitted job in a no-cloud deployment with measured latency evidence.',
      startLine: 1,
      endLine: 1,
    }])

    const draft = [
      '# Scheduler report',
      '',
      'The documented scheduler uses a bounded queue for every submitted job in a no-cloud deployment [L1].',
      '**Deployment requirement.** The user requested a no-cloud deployment recommendation for this scheduler.',
      '**Evidence gap.** Published latency measurements for this exact deployment are not present in SOURCE_PACK.',
    ].join('\n')
    // Compact editors often preserve a bold lead before emitting the requested
    // marker. The server normalizes that visible marker to the required first
    // position before it accepts and scores the cleanup.
    const rawCleanup = [
      '# Scheduler report',
      '',
      'The documented scheduler uses a bounded queue for every submitted job in a no-cloud deployment [L1].',
      '**Deployment requirement.** Task premise: The user requested a no-cloud deployment recommendation for this scheduler.',
      '**Evidence gap.** Unknown: Published latency measurements for this exact deployment are not present in SOURCE_PACK.',
    ].join('\n')
    const cleanup = [
      '# Scheduler report',
      '',
      'The documented scheduler uses a bounded queue for every submitted job in a no-cloud deployment [L1].',
      'Task premise: **Deployment requirement.** The user requested a no-cloud deployment recommendation for this scheduler.',
      'Unknown: **Evidence gap.** Published latency measurements for this exact deployment are not present in SOURCE_PACK.',
    ].join('\n')
    const repairSystemPrompts: string[] = []
    let llmCalls = 0
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({ error: 'search offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/v1/chat/completions')) {
        llmCalls += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          stream?: boolean
          messages?: Array<{ role?: string; content?: string }>
        }
        if (body.stream === false) {
          repairSystemPrompts.push(
            body.messages?.find((message) => message.role === 'system')?.content ?? ''
          )
          return Response.json({
            choices: [{ message: { content: repairSystemPrompts.length === 1 ? draft : rawCleanup } }],
          })
        }
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: draft } }] })}\n\n` +
          'data: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const requestId = `cleanup-retry-${crypto.randomUUID()}`
    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'documented scheduler bounded queue no-cloud deployment latency evidence',
        requestId,
      }),
    })
    const stream = await response.text()
    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: { answerText: string; grounding: { citationCoveragePct: number } }
    }

    expect(llmCalls).toBe(1)
    expect(repairSystemPrompts).toHaveLength(0)
    expect(stream).toContain('"type":"answer_replace","data":""')
    expect(record.answerText).toBe(draft)
    expect(record.answerText).not.toBe(cleanup)
    expect(record.grounding.citationCoveragePct).toBeLessThan(80)
  })

  it('retrieves on a standalone query while answering the user-visible follow-up', async () => {
    let searchedFor = ''
    let userPrompt = ''
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        searchedFor = new URL(url).searchParams.get('q') ?? ''
        return new Response(JSON.stringify({
          results: [{
            title: 'SQLite journaling comparison',
            url: 'https://sqlite.org/wal.html',
            content: 'WAL and rollback journals use different concurrency models.',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>
        }
        userPrompt = body.messages?.at(-1)?.content ?? ''
        return new Response(
          'data: {"choices":[{"delta":{"content":"WAL improves reader/writer concurrency [1]."}}]}\n\n' +
          'data: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'How does it compare?',
        retrievalQuery: 'SQLite WAL versus rollback journal concurrency',
        requestId: `rewritten-followup-test-${crypto.randomUUID()}`,
      }),
    })
    const stream = await response.text()

    expect(searchedFor).toBe('SQLite WAL versus rollback journal concurrency')
    expect(userPrompt).toContain('Question: How does it compare?')
    expect(userPrompt).not.toContain('Question: SQLite WAL versus rollback journal concurrency')
    expect(stream).toContain('https://sqlite.org/wal.html')
    expect(stream).toContain('"type":"done"')
  })

  it('does not report success when llama-server closes before a terminal frame', async () => {
    const requestId = `truncated-upstream-${crypto.randomUUID()}`
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({
          results: [{
            title: 'SQLite WAL',
            url: 'https://sqlite.org/wal.html',
            content: 'WAL permits concurrent readers.',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"A partial grounded answer [1]"}}]}\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'SQLite WAL readers', requestId }),
    })
    const stream = await response.text()
    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: { outcome: string; degraded: boolean; answerText: string; metrics: { outputTokens: number } }
    }

    expect(response.status).toBe(200)
    expect(stream).toContain('"type":"error"')
    expect(stream).not.toContain('"type":"done"')
    expect(recordResponse.status).toBe(200)
    expect(record.outcome).toBe('interrupted')
    expect(record.degraded).toBe(true)
    expect(record.answerText).toContain('partial grounded answer')
    expect(record.metrics.outputTokens).toBeGreaterThan(0)
  })

  it('retries a reasoning-only length completion once with thinking disabled', async () => {
    const requestId = `reasoning-budget-retry-${crypto.randomUUID()}`
    const llmBodies: Array<Record<string, unknown>> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({
          results: [{
            title: 'SQLite WAL documentation',
            url: 'https://sqlite.org/wal.html',
            content: 'SQLite WAL permits readers and a writer to proceed concurrently.',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        llmBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        if (llmBodies.length === 1) {
          return new Response([
            'data: {"choices":[{"delta":{"reasoning_content":"Long private reasoning with no answer."}}]}',
            '',
            'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":100,"completion_tokens":1800,"total_tokens":1900}}',
            '',
          ].join('\n'), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
        }
        return new Response([
          'data: {"choices":[{"delta":{"content":"WAL allows concurrent readers and one writer [1]."}}]}',
          '',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":12,"total_tokens":112}}',
          '',
        ].join('\n'), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'SQLite WAL concurrency', requestId }),
    })
    const stream = await response.text()
    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: { outcome: string; answerText: string; degraded: boolean; metrics: { outputTokens: number } }
    }

    expect(llmBodies).toHaveLength(2)
    expect(llmBodies[0]?.chat_template_kwargs).toEqual({ enable_thinking: false })
    expect(llmBodies[1]?.chat_template_kwargs).toEqual({ enable_thinking: false })
    expect(stream).toContain('Reasoning budget reached')
    expect(stream).toContain('WAL allows concurrent readers')
    expect(stream).not.toContain('"type":"error"')
    expect(stream).toContain('"type":"done"')
    expect(record.outcome).toBe('succeeded')
    expect(record.answerText).toContain('WAL allows concurrent readers')
    expect(record.degraded).toBe(true)
    expect(record.metrics.outputTokens).toBe(1812)
  })

  it('never records success when both reasoning and answer retry are empty', async () => {
    const requestId = `reasoning-budget-empty-${crypto.randomUUID()}`
    let llmCalls = 0
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({
          results: [{
            title: 'SQLite WAL documentation',
            url: 'https://sqlite.org/wal.html',
            content: 'SQLite WAL concurrency evidence.',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        llmCalls += 1
        return new Response(llmCalls === 1
          ? 'data: {"choices":[{"delta":{"reasoning_content":"reasoning only"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n'
          : 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'SQLite WAL concurrency', requestId }),
    })
    const stream = await response.text()
    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: { outcome: string; answerText: string; error: string | null }
    }

    expect(llmCalls).toBe(2)
    expect(stream).toContain('spent its whole reply thinking and gave no answer, although KeepIndex asked it not to think')
    expect(stream).toContain('turn thinking off where this model runs')
    expect(stream).toContain('"type":"error"')
    expect(stream).not.toContain('"type":"done"')
    expect(record.outcome).toBe('interrupted')
    expect(record.answerText).toBe('')
    expect(record.error).toContain('produced no answer')
  })

  it('records web.state as skipped when target=vault (KIX-13)', async () => {
    const requestId = `target-vault-${crypto.randomUUID()}`
    __test__.setKnowledgeIndex([{
      id: 'vault:1',
      filePath: '/home/user/vault/note.md',
      fileName: 'note.md',
      content: 'Local SQLite knowledge note.',
      metadata: { sourceKind: 'note' },
      startLine: 1,
      endLine: 1,
    }])
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        throw new Error('SearXNG should not be called when target=vault')
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"Answer from vault [L1]."},"finish_reason":"stop"}]}\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Local SQLite knowledge', target: 'vault', requestId }),
    })
    expect(response.status).toBe(200)
    await response.text()

    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: {
        retrievalDiagnostics: {
          web: { state: string; attempted: boolean }
          local: { state: string; attempted: boolean }
        }
      }
    }
    expect(record.retrievalDiagnostics.web.state).toBe('skipped')
    expect(record.retrievalDiagnostics.web.attempted).toBe(false)
    expect(record.retrievalDiagnostics.local.state).toBe('ok')
  })

  it('grades truncated completions with truncated flag and persists grounding (KIX-20)', async () => {
    const requestId = `truncated-grading-${crypto.randomUUID()}`
    __test__.setKnowledgeIndex([{
      id: 'vault:1',
      filePath: '/vault/note.md',
      fileName: 'note.md',
      content: 'SQLite WAL checkpoint evidence.',
      startLine: 1,
      endLine: 1,
    }])
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          'data: {"choices":[{"delta":{"content":"SQLite WAL checkpoint concurrency allows readers [L1] while writers append fresh frames."},"finish_reason":"length"}]}\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'SQLite WAL checkpoint', requestId }),
    })
    const stream = await response.text()
    expect(stream).toContain('"type":"quality"')
    expect(stream).toContain('"truncated":true')
    expect(stream).toContain('"type":"error"')

    const recordResponse = await app.request(`/api/queries/${requestId}`)
    const { record } = await recordResponse.json() as {
      record: {
        outcome: string
        grounding: { status: string; truncated?: boolean; citationCoveragePct: number } | null
      }
    }
    expect(record.outcome).toBe('interrupted')
    expect(record.grounding).toBeDefined()
    expect(record.grounding?.truncated).toBe(true)
    expect(record.grounding?.citationCoveragePct).toBeGreaterThan(0)
  })

  it('returns status discriminator for related and takeaways on failure (KIX-21)', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/v1/chat/completions')) {
        return new Response('internal error', { status: 500 })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const relatedRes = await app.request('/api/related', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'What is SQLite WAL?',
        answer: 'SQLite Write-Ahead Logging allows concurrent readers and writers without lock contention.',
      }),
    })
    expect(relatedRes.status).toBe(200)
    const relatedBody = await relatedRes.json() as { status: string; questions: string[] }
    expect(relatedBody.status).toBe('unavailable')
    expect(relatedBody.questions).toEqual([])

    const takeawaysRes = await app.request('/api/takeaways', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answer: 'SQLite Write-Ahead Logging allows concurrent readers and writers without lock contention, keeping reader snapshots isolated while writers append frames.',
      }),
    })
    expect(takeawaysRes.status).toBe(200)
    const takeawaysBody = await takeawaysRes.json() as { status: string; takeaways: string[] }
    expect(takeawaysBody.status).toBe('skipped')
    expect(takeawaysBody.takeaways).toEqual([])
  })
})

describe('useful evidence when the selected model fails', () => {
  it('replaces an invented release with clearly labelled, exact local source excerpts', async () => {
    __test__.setKnowledgeIndex([{
      id: 'widget-release', filePath: '/home/user/projects/widget-tool/CHANGELOG.md', fileName: 'CHANGELOG.md',
      content: '# Widget Tool Changelog\n\n## 2.8.1 - 2026-09-11\n\nWidget Tool adds a reusable workflow library and safer keyboard handling in this release.\n',
      startLine: 1, endLine: 5,
    }])
    let calls = 0
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/chat/completions')) {
        calls++
        return new Response('data: {"choices":[{"delta":{"content":"Widget Tool version 9.9.9 introduces an invented cloud architecture [L1]."}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
      }
      throw new Error(`Unexpected external request for local evidence: ${url}`)
    }) as typeof fetch
    const response = await app.request('/api/ask/stream', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'latest widget-tool release and features', target: 'files' }) })
    const events = (await response.text()).split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)))
    const replacement = events.find((event) => event.type === 'answer_replace')
    expect(replacement?.data).toContain('2.8.1')
    expect(replacement?.data).toContain('Widget Tool adds a reusable workflow library and safer keyboard handling in this release.')
    expect(replacement?.data).not.toContain('9.9.9')
    expect(events.find((event) => event.type === 'quality')?.data.answerMode).toBe('extractive')
    expect(events.at(-1)?.data.grounded).toBe(true)
    expect(calls).toBe(1)
  })

  it('extracts takeaways without another model call or invented prose', async () => {
    globalThis.fetch = (async () => { throw new Error('takeaways must not call AI') }) as typeof fetch
    const first = 'Readers retain a consistent snapshot while the writer appends frames to the log [1].'
    const answer = `${first}\n\n${'Background explanation without a citation. '.repeat(35)}`
    const response = await app.request('/api/takeaways', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answer }) })
    expect((await response.json()).takeaways).toEqual([first])
  })
})

describe('same-origin evidence', () => {
  it('labels a vault clipping of a moved web page as a saved copy, not corroboration', async () => {
    __test__.setKnowledgeIndex([{
      id: 'vault:clip',
      filePath: '/home/user/vault/Clippings/Lattice routing guide.md',
      fileName: 'Lattice routing guide.md',
      content: '---\ntitle: Lattice routing guide\nsource: "https://docs.lattice.example/research/lattice-routing-guide"\ncreated: 2024-12-25\n---\nLattice routing guide: prefer a fixed workflow before adding a routing agent.',
      startLine: 1,
      endLine: 6,
    }])
    let systemPrompt = ''
    let userPrompt = ''
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({
          results: [{
            title: 'Lattice routing guide',
            url: 'https://docs.lattice.example/engineering/lattice-routing-guide',
            content: 'Lattice routing guide: prefer a fixed workflow before adding a routing agent.',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: Array<{ role: string; content: string }> }
        systemPrompt = body.messages?.[0]?.content ?? ''
        userPrompt = body.messages?.at(-1)?.content ?? ''
        return new Response(
          'data: {"choices":[{"delta":{"content":"The live page is at `https://docs.lattice.example/engineering/lattice-routing-guide` and prefers a fixed workflow first [1]. The saved copy [L1] names `Lattice routing guide.md` as its file."}}]}\n\n' +
          'data: [DONE]\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const response = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'What does the Lattice routing guide say about a fixed workflow before a routing agent?', requestId: `origin-${crypto.randomUUID()}` }),
    })
    const stream = await response.text()
    const sourceLine = stream.split('\n').find((line) => line.includes('"type":"sources"'))!
    const sources = JSON.parse(sourceLine.slice('data: '.length)) as { data: { local: Array<{ sameOrigin?: unknown }> } }

    expect(sources.data.local[0]?.sameOrigin).toEqual({ webSource: 1, match: 'moved' })
    expect(userPrompt).toContain('[saved copy of web source [1]; the page has since moved to that address]')
    expect(systemPrompt).toContain('Never present the pair as independent corroboration')
    expect(stream).toContain('"type":"done"')
    expect(stream).not.toContain('Cited evidence does not contain')
  })
})
