/**
 * Local knowledge index: file walking, extraction, chunking, and the SQLite
 * FTS5 candidate store.
 *
 * v1.1 kept every chunk in process memory with per-chunk term-frequency maps
 * and rewrote the whole chunk table on each refresh. At 160,000 chunks that
 * held ~5 GiB resident, doubled during refresh, and blocked the event loop for
 * tens of seconds inside one synchronous transaction. This module keeps the
 * corpus in SQLite, generates a bounded candidate set with FTS5 bm25, and
 * refreshes a root incrementally in small committed batches. The ranking
 * rules in index.ts still run unchanged over those candidates.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { asRows, inTransaction, parseJson, prepare, type Row, type SqliteDatabase, type SqlValue } from './database'
import {
  DOCUMENT_EXTENSIONS,
  classifySourceKind,
  extractIndexableFile,
  type ExtractedFileMetadata,
  type IndexedSourceKind,
} from './document-extraction'
import { normalizeSemanticVersions } from './retrieval'
import { needsTextLookup, shortTermsInText, textLookupGlob } from './short-terms'

// Credential keywords are word-bounded on whitespace as well as punctuation:
// real secret files are routinely named "pypi token foo.md" or "API KEY x.md".
// The boundary still has to reject substrings, or "tokenizer.md",
// "keynote-outline.md" and "secretary-notes.md" would disappear from search.
export const SENSITIVE_FILE_PATTERN =
  /(^|[\s._-])(\.env|credentials?|secrets?|passwd|passphrase|private[\s._-]?keys?|api[\s._-]?keys?|access[\s._-]?tokens?|tokens?|(?:recovery|backup)[\s._-]*codes?|id_rsa|id_ed25519)([\s._-]|$)|\.(pem|key|p12|pfx)$/i

export const DEFAULT_EXCLUDED_DIRECTORIES = new Set([
  '.git', '.hg', '.svn', '.obsidian', '.trash', '.cache',
  'node_modules', 'dist', 'build', 'coverage', '__pycache__', '.venv', 'venv',
  'repomix-output', '__NUKED', 'experiment-results', '.turbo', 'turbo',
  '.next', 'next', '.nuxt', 'nuxt', '.output', 'output', 'target',
  'bin', 'obj', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  '.yarn', '.pnpm', 'tmp', 'temp',
  'lancedb', '.lancedb', 'chroma', '.chroma',
])

export const MAX_INDEX_FILE_BYTES = 4 * 1024 * 1024
export const MAX_INDEX_DOCUMENT_BYTES = 32 * 1024 * 1024
/** Changing extraction or chunking semantics must bump this to invalidate reuse. */
export const LOCAL_INDEX_FORMAT = 'chunk-v2:1100/180'

export type LocalDuplicateFingerprint = {
  normalized: string
  tokenCount: number
  shingles: Set<string>
}

export type KnowledgeChunk = {
  id: string
  filePath: string
  fileName: string
  content: string
  startLine: number
  endLine: number
  metadata?: Partial<ExtractedFileMetadata> & { modifiedAt?: number }
  termFreqs?: Map<string, number>
  docLength?: number
  /** Exact tokens of the file name, so "cat" cannot match "concatenate.md". */
  nameTokens?: Set<string>
  /** Exact tokens of the directory portion of the path. */
  pathTokens?: Set<string>
  /** Boilerplate-reduced text used only for ranking. The original content remains citable. */
  searchContent?: string
  /** Lazily-computed content signature used to suppress copied/archived variants. */
  duplicateFingerprint?: LocalDuplicateFingerprint
}

// Semantic versions collapse identically in documents and queries, or a query
// for "react 18.3.1" emits a token no document can carry.
export function tokenizeSearchTerms(input: string): string[] {
  return normalizeSemanticVersions(input)
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length >= 2)
}

function preserveNewlines(value: string): string {
  return value.replace(/[^\n]/g, ' ')
}

function decodeCommonHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&', apos: "'", gt: '>', hellip: '…', laquo: '«', ldquo: '“',
    lsquo: '‘', lt: '<', nbsp: ' ', quot: '"', raquo: '»', rdquo: '”',
    rsquo: '’', shy: '', middot: '·', ndash: '–', mdash: '—',
  }
  return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi, (entity, decimal, hex, name) => {
    if (decimal) {
      const codePoint = Number(decimal)
      return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity
    }
    if (hex) {
      const codePoint = Number.parseInt(hex, 16)
      return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity
    }
    return named[String(name).toLowerCase()] ?? entity
  })
}

/**
 * Reduces HTML and generated Marp markup to visible evidence while preserving
 * the original line count. Generated Marp headers plus footer/navigation
 * blocks are presentation boilerplate, not evidence; indexing them once per
 * slide made a presenter's name appear more relevant than the slide body.
 * Ordinary HTML headers remain searchable because they can contain real page
 * titles and introductory evidence.
 */
export function cleanKnowledgeText(text: string, fileName = ''): string {
  if (!/\.html?$/i.test(fileName)) return text

  const isMarp = /data-marpit-svg|data-marpit-pagination|data-paginate|marpit/i.test(text)
  let cleaned = text
    .replace(/<!--[\s\S]*?-->/g, preserveNewlines)
    .replace(
      /<(script|style|noscript|template|footer|nav)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      preserveNewlines
    )
    // A generated pagination node is repeated on every Marp slide and carries
    // no semantic evidence. Keep its newlines so citation line ranges remain
    // traceable to the source file.
    .replace(
      /<([a-z][a-z0-9:-]*)\b[^>]*(?:data-marpit-pagination|class=["'][^"']*(?:pagination|page-number)[^"']*["'])[^>]*>[\s\S]*?<\/\1\s*>/gi,
      preserveNewlines
    )
  if (isMarp) {
    cleaned = cleaned.replace(/<header\b[^>]*>[\s\S]*?<\/header\s*>/gi, preserveNewlines)
  }
  cleaned = cleaned.replace(/<[^>]+>/g, ' ')

  cleaned = decodeCommonHtmlEntities(cleaned)
  const lines = cleaned.split('\n').map((line) => {
    const compact = line.replace(/[\t ]+/g, ' ').trim()
    if (!compact) return ''
    if (isMarp && /^(?:slide\s*)?\d+(?:\s*\/\s*\d+)?$/i.test(compact)) return ''
    return compact
  })
  return lines.join('\n')
}

/** Lines as an editor numbers them: a final newline ends the last line, it does not start a new one. */
export function editorLines(text: string): string[] {
  // Same line endings as chunkText, so a CR-only or CRLF file numbers the same in reads and hits.
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

export function chunkText(
  text: string,
  targetSize = 900,
  overlap = 140,
  fileName = ''
): Array<{ content: string; startLine: number; endLine: number }> {
  const lines = cleanKnowledgeText(text.replace(/\r\n?/g, '\n'), fileName).split('\n')
  // Cleaning keeps the line count, so the source's editor lines bound every chunk's end.
  const lastLine = editorLines(text).length
  const chunks: Array<{ content: string; startLine: number; endLine: number }> = []
  let start = 0

  while (start < lines.length) {
    let end = start
    let size = 0
    while (end < lines.length) {
      const nextSize = size + lines[end].length + (end > start ? 1 : 0)
      const reachedBoundary = size >= targetSize && (lines[end].trim() === '' || nextSize >= targetSize * 1.35)
      if (reachedBoundary && end > start) break
      size = nextSize
      end += 1
      if (size >= targetSize * 1.35) break
    }

    if (end === start) end += 1
    const content = lines.slice(start, end).join('\n').trimEnd()
    if (content.trim()) {
      chunks.push({ content, startLine: start + 1, endLine: Math.min(end, lastLine) })
    }
    if (end >= lines.length) break

    let overlapStart = end
    let overlapSize = 0
    while (overlapStart > start + 1 && overlapSize < overlap) {
      overlapStart -= 1
      overlapSize += lines[overlapStart].length + 1
    }
    start = Math.max(start + 1, overlapStart)
  }

  return chunks
}

/**
 * The exact token stream a chunk is scored on. File names and aliases are
 * repeated deliberately (a bounded field boost), and the same stream feeds
 * FTS5, so SQLite's bm25 candidate order matches the JavaScript scorer.
 */
export function chunkScoringTokens(chunk: Pick<KnowledgeChunk, 'fileName' | 'metadata'> & { searchContent: string }): string[] {
  const aliases = (chunk.metadata?.aliases ?? []).join(' ')
  const tags = (chunk.metadata?.tags ?? []).join(' ')
  const outgoingLinks = (chunk.metadata?.outgoingLinks ?? []).join(' ')
  return tokenizeSearchTerms(
    `${chunk.fileName} ${chunk.fileName} ${aliases} ${aliases} ${tags} ${outgoingLinks} ${chunk.searchContent}`
  )
}

/** Short terms the full-text index cannot hold, read from the same fields. */
function chunkShortTerms(chunk: Pick<KnowledgeChunk, 'fileName' | 'metadata'>, text: string): string[] {
  const stem = chunk.fileName.replace(/\.[A-Za-z0-9]+$/, '')
  return [stem, ...(chunk.metadata?.aliases ?? []), ...(chunk.metadata?.tags ?? []), text].flatMap(shortTermsInText)
}

/** Computes the per-chunk ranking fields. Idempotent; returns the token count. */
export function prepareChunkForScoring(chunk: KnowledgeChunk): number {
  // Existing snapshots may predate HTML cleanup, so sanitize again. The
  // operation is idempotent and keeps the persisted row shape stable.
  chunk.searchContent = cleanKnowledgeText(chunk.content, chunk.fileName)
  chunk.duplicateFingerprint = undefined
  const aliases = (chunk.metadata?.aliases ?? []).join(' ')
  const tokens = chunkScoringTokens({ fileName: chunk.fileName, metadata: chunk.metadata, searchContent: chunk.searchContent })
  const termFreqs = new Map<string, number>()
  for (const token of tokens) termFreqs.set(token, (termFreqs.get(token) ?? 0) + 1)
  // Not counted in docLength, which must keep matching the stored token_count.
  for (const term of chunkShortTerms(chunk, chunk.searchContent)) termFreqs.set(term, (termFreqs.get(term) ?? 0) + 1)
  chunk.termFreqs = termFreqs
  chunk.docLength = tokens.length
  chunk.nameTokens = new Set([
    ...tokenizeSearchTerms(`${chunk.fileName} ${aliases}`),
    ...chunkShortTerms({ fileName: chunk.fileName, metadata: { aliases: chunk.metadata?.aliases } }, ''),
  ])
  chunk.pathTokens = new Set(tokenizeSearchTerms(chunk.filePath.slice(0, chunk.filePath.length - chunk.fileName.length)))
  return tokens.length
}

export function sha1(value: string): string {
  return createHash('sha1').update(value).digest('hex')
}

/** Stable while a passage's file, coordinates, and text are unchanged. */
export function stableChunkId(filePath: string, startLine: number, endLine: number, contentHash: string): string {
  return sha1(`${filePath}\0${startLine}\0${endLine}\0${contentHash}`).slice(0, 32)
}

export function metadataFallback(fullPath: string, fileName: string, size: number, modifiedAt: number, obsidianRoot: boolean): {
  text: string
  metadata: ExtractedFileMetadata & { modifiedAt: number }
} {
  const extension = extname(fileName).toLowerCase()
  const sourceKind = classifySourceKind(fileName, obsidianRoot)
  const parts = fullPath.replace(/\\/g, '/').split('/').filter(Boolean)
  return {
    text: `[File metadata]\nName: ${fileName}\nExtension: ${extension || '(none)'}\nPath: ${parts.slice(-3).join('/')}\nSize: ${size} bytes\nModified: ${new Date(modifiedAt).toISOString()}`,
    metadata: {
      extension,
      sourceKind,
      mimeType: 'application/octet-stream',
      extractor: 'metadata',
      metadataOnly: true,
      aliases: [],
      tags: [],
      outgoingLinks: [],
      modifiedAt,
    },
  }
}

// ---------------------------------------------------------------------------
// Filesystem walk
// ---------------------------------------------------------------------------

export type WalkCounters = {
  skippedSensitiveFiles: number
  skippedUnreadableFiles: number
  skippedExcludedFiles: number
  skippedSymlinks: number
}

export type WalkedFile = { fullPath: string; fileName: string; size: number; modifiedAt: number }

/**
 * Deterministic depth-first walk of one authorized root. Symlinks are never
 * followed, hidden and default-excluded directories are skipped, and a
 * credential-shaped file name is never read.
 */
export async function* walkKnowledgeFiles(
  root: string,
  options: { signal?: AbortSignal; excludedPatterns?: string[]; counters: WalkCounters }
): AsyncGenerator<WalkedFile> {
  const excluded = options.excludedPatterns ?? []
  const counters = options.counters
  async function* walk(directory: string): AsyncGenerator<WalkedFile> {
    options.signal?.throwIfAborted()
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      counters.skippedUnreadableFiles += 1
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      options.signal?.throwIfAborted()
      const full = join(directory, entry.name)
      if (entry.isSymbolicLink()) {
        counters.skippedSymlinks += 1
        continue
      }
      if (entry.isDirectory()) {
        const lowerName = entry.name.toLowerCase()
        const isExcluded =
          DEFAULT_EXCLUDED_DIRECTORIES.has(entry.name) ||
          DEFAULT_EXCLUDED_DIRECTORIES.has(lowerName) ||
          entry.name.startsWith('.') ||
          excluded.some((pattern) => entry.name === pattern || relative(root, full).includes(pattern))
        if (!isExcluded) yield* walk(full)
        continue
      }
      if (!entry.isFile()) continue
      if (entry.name.startsWith('.') || SENSITIVE_FILE_PATTERN.test(entry.name)) {
        counters.skippedSensitiveFiles += 1
        continue
      }
      if (excluded.length > 0) {
        const rel = relative(root, full)
        if (excluded.some((pattern) => entry.name === pattern || rel.includes(pattern))) {
          counters.skippedExcludedFiles += 1
          continue
        }
      }
      let info
      try {
        info = await stat(full)
      } catch {
        counters.skippedUnreadableFiles += 1
        continue
      }
      yield { fullPath: full, fileName: entry.name, size: info.size, modifiedAt: info.mtimeMs }
    }
  }
  yield* walk(root)
}

export type ExtractedKnowledgeFile = {
  text: string
  metadata: ExtractedFileMetadata & { modifiedAt: number }
  skippedLarge: boolean
  extractionFailed: boolean
}

export async function extractKnowledgeFile(file: WalkedFile, obsidianRoot: boolean): Promise<ExtractedKnowledgeFile> {
  const extension = extname(file.fileName).toLowerCase()
  const extractionLimit = DOCUMENT_EXTENSIONS.has(extension) ? MAX_INDEX_DOCUMENT_BYTES : MAX_INDEX_FILE_BYTES
  if (file.size > extractionLimit) {
    return { ...metadataFallback(file.fullPath, file.fileName, file.size, file.modifiedAt, obsidianRoot), skippedLarge: true, extractionFailed: false }
  }
  try {
    const extracted = await extractIndexableFile({
      path: file.fullPath,
      fileName: file.fileName,
      size: file.size,
      modifiedAt: file.modifiedAt,
      obsidianRoot,
      readText: () => readFile(file.fullPath, 'utf-8'),
    })
    return { text: extracted.text, metadata: { ...extracted.metadata, modifiedAt: file.modifiedAt }, skippedLarge: false, extractionFailed: false }
  } catch {
    // A missing optional extractor must not make the file disappear from
    // ordinary filesystem search.
    return { ...metadataFallback(file.fullPath, file.fileName, file.size, file.modifiedAt, obsidianRoot), skippedLarge: false, extractionFailed: true }
  }
}

export type IndexDirectoryResult = {
  chunks: KnowledgeChunk[]
  fileCount: number
  indexedBytes: number
  latestModifiedAt: number
  noteCount: number
  documentCount: number
  codeFileCount: number
  metadataFileCount: number
  formatCounts: Record<string, number>
  obsidian: boolean
  capped: boolean
  skippedLargeFiles: number
  skippedSensitiveFiles: number
  skippedUnreadableFiles: number
}

export async function isObsidianRoot(root: string): Promise<boolean> {
  return stat(join(root, '.obsidian')).then((value) => value.isDirectory()).catch(() => false)
}

/**
 * In-memory walk used by tests and diagnostics. Production refreshes use
 * `refreshResource`, which writes the same chunks incrementally to SQLite.
 */
export async function indexDirectory(
  dirPath: string,
  signal?: AbortSignal,
  limits: { maxFiles: number; maxChunks: number } = { maxFiles: 8000, maxChunks: 80000 },
  customExcludePatterns: string[] = []
): Promise<IndexDirectoryResult> {
  const chunks: KnowledgeChunk[] = []
  const formatCounts: Record<string, number> = {}
  const counters: WalkCounters = { skippedSensitiveFiles: 0, skippedUnreadableFiles: 0, skippedExcludedFiles: 0, skippedSymlinks: 0 }
  let fileCount = 0
  let indexedBytes = 0
  let latestModifiedAt = 0
  let noteCount = 0
  let documentCount = 0
  let codeFileCount = 0
  let metadataFileCount = 0
  let capped = false
  let skippedLargeFiles = 0
  const obsidian = await isObsidianRoot(dirPath)
  for await (const file of walkKnowledgeFiles(dirPath, { signal, excludedPatterns: customExcludePatterns, counters })) {
    if (fileCount >= limits.maxFiles || chunks.length >= limits.maxChunks) {
      capped = true
      break
    }
    const extracted = await extractKnowledgeFile(file, obsidian)
    if (extracted.skippedLarge) skippedLargeFiles += 1
    if (extracted.extractionFailed) counters.skippedUnreadableFiles += 1
    const fileChunks = chunkText(extracted.text, 1100, 180, file.fileName)
    for (const chunk of fileChunks) {
      if (chunks.length >= limits.maxChunks) {
        capped = true
        break
      }
      chunks.push({
        id: crypto.randomUUID(),
        filePath: file.fullPath,
        fileName: file.fileName,
        content: chunk.content,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        metadata: extracted.metadata,
      })
    }
    if (fileChunks.length === 0) continue
    fileCount += 1
    indexedBytes += file.size
    latestModifiedAt = Math.max(latestModifiedAt, file.modifiedAt)
    const kind = extracted.metadata.sourceKind
    if (kind === 'note') noteCount += 1
    if (kind === 'document') documentCount += 1
    if (kind === 'code') codeFileCount += 1
    if (extracted.metadata.metadataOnly) metadataFileCount += 1
    const format = extracted.metadata.extension || '(none)'
    formatCounts[format] = (formatCounts[format] ?? 0) + 1
    if (capped) break
  }
  return {
    chunks,
    fileCount,
    indexedBytes,
    latestModifiedAt,
    noteCount,
    documentCount,
    codeFileCount,
    metadataFileCount,
    formatCounts,
    obsidian,
    capped,
    skippedLargeFiles,
    skippedSensitiveFiles: counters.skippedSensitiveFiles,
    skippedUnreadableFiles: counters.skippedUnreadableFiles,
  }
}

// ---------------------------------------------------------------------------
// SQLite store
// ---------------------------------------------------------------------------

export type LocalSqlFilter = {
  sourceKinds?: IndexedSourceKind[]
  extensions?: string[]
  pathContains?: string
  before?: number
  after?: number
  tags?: string[]
}

export type ManifestRow = {
  filePath: string
  resourceId: string
  fileName: string
  size: number | null
  modifiedAt: number | null
  contentHash: string | null
  extractor: string | null
  sourceKind: IndexedSourceKind | null
  extension: string | null
  indexedBytes: number
  status: 'indexed' | 'metadata' | 'error' | 'empty'
  error: string | null
  chunkCount: number
  indexedAt: number
}

export type PendingFileWrite = {
  manifest: Omit<ManifestRow, 'indexedAt'>
  /** Omitted when the extracted text is unchanged and only file facts moved. */
  chunks?: Array<{ content: string; startLine: number; endLine: number; metadata: ExtractedFileMetadata & { modifiedAt: number } }>
}

export type LocalIndexStats = {
  chunkCount: number
  indexedChunkCount: number
  pendingChunkCount: number
  avgDocLength: number
}

const RANGE_UPPER = String.fromCharCode(0x30) // '0' follows '/' in byte order.

function rootRange(root: string): [string, string] {
  const prefix = root.endsWith('/') ? root : `${root}/`
  return [prefix, `${prefix.slice(0, -1)}${RANGE_UPPER}`]
}

function tagsText(tags: string[] | undefined): string {
  const normalized = (tags ?? []).map((tag) => tag.toLowerCase().replace(/^#/, '').trim()).filter(Boolean)
  return normalized.length > 0 ? ` ${normalized.join(' ')} ` : ''
}

function rowToChunk(row: Row): KnowledgeChunk {
  return {
    id: String(row.id ?? ''),
    filePath: String(row.file_path ?? ''),
    fileName: String(row.file_name ?? ''),
    content: String(row.content ?? ''),
    startLine: Number(row.start_line ?? 1),
    endLine: Number(row.end_line ?? row.start_line ?? 1),
    metadata: parseJson<KnowledgeChunk['metadata']>(row.metadata_json, {}),
  }
}

function rowToManifest(row: Row): ManifestRow {
  return {
    filePath: String(row.file_path ?? ''),
    resourceId: String(row.resource_id ?? ''),
    fileName: String(row.file_name ?? ''),
    size: row.size == null ? null : Number(row.size),
    modifiedAt: row.modified_at == null ? null : Number(row.modified_at),
    contentHash: row.content_hash == null ? null : String(row.content_hash),
    extractor: row.extractor == null ? null : String(row.extractor),
    sourceKind: row.source_kind == null ? null : String(row.source_kind) as IndexedSourceKind,
    extension: row.extension == null ? null : String(row.extension),
    indexedBytes: Number(row.indexed_bytes ?? 0),
    status: String(row.status ?? 'indexed') as ManifestRow['status'],
    error: row.error == null ? null : String(row.error),
    chunkCount: Number(row.chunk_count ?? 0),
    indexedAt: Number(row.indexed_at ?? 0),
  }
}

const CHUNK_COLUMNS = 'c.rowid AS rowid, c.id, c.file_path, c.file_name, c.content, c.start_line, c.end_line, c.metadata_json'

export class LocalIndexStore {
  private cachedStats: LocalIndexStats | null = null
  private readonly cachedTextMatches = new Map<string, number[]>()

  constructor(private readonly db: SqliteDatabase, private readonly now: () => number = Date.now) {}

  invalidateStats(): void {
    this.cachedStats = null
    this.cachedTextMatches.clear()
  }

  stats(): LocalIndexStats {
    if (this.cachedStats) return this.cachedStats
    const row = prepare(
      this.db,
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(fts_state = 1), 0) AS indexed,
              COALESCE(SUM(CASE WHEN fts_state = 1 THEN token_count ELSE 0 END), 0) AS tokens
       FROM knowledge_chunks`
    ).get() as Row | undefined
    const total = Number(row?.total ?? 0)
    const indexed = Number(row?.indexed ?? 0)
    this.cachedStats = {
      chunkCount: total,
      indexedChunkCount: indexed,
      pendingChunkCount: total - indexed,
      avgDocLength: indexed > 0 ? Number(row?.tokens ?? 0) / indexed : 0,
    }
    return this.cachedStats
  }

  /** Document frequencies from the FTS vocabulary; unknown terms map to 0. */
  docFreqs(terms: readonly string[]): Map<string, number> {
    const output = new Map<string, number>()
    const unique = Array.from(new Set(terms)).slice(0, 64)
    for (const term of unique) output.set(term, 0)
    if (unique.length === 0) return output
    const rows = asRows(prepare(
      this.db,
      `SELECT term, doc FROM knowledge_fts_vocab WHERE term IN (${unique.map(() => '?').join(', ')})`
    ).all(...unique))
    for (const row of rows) output.set(String(row.term ?? ''), Number(row.doc ?? 0))
    for (const term of unique) {
      if (needsTextLookup(term)) output.set(term, this.textMatches(term).length)
    }
    return output
  }

  /**
   * Rows that hold a short term, from the note text and, for a two-letter term,
   * the index too. One scan per term, kept until the index changes.
   */
  private textMatches(term: string): number[] {
    const cached = this.cachedTextMatches.get(term)
    if (cached) return cached
    const matches = new Set<number>()
    if (/^[a-z]{2}$/.test(term)) {
      const indexed = asRows(prepare(this.db, 'SELECT rowid FROM knowledge_fts WHERE knowledge_fts MATCH ?').all(`"${term}"`))
      for (const row of indexed) matches.add(Number(row.rowid))
    }
    const glob = textLookupGlob(term)
    const rows = asRows(prepare(
      this.db,
      `SELECT ${CHUNK_COLUMNS} FROM knowledge_chunks c
       WHERE c.fts_state = 1 AND (' ' || c.content || ' ' GLOB ? OR ' ' || c.file_name || ' ' GLOB ? OR c.metadata_json GLOB ?)`
    ).all(glob, glob, glob))
    for (const row of rows) {
      const chunk = rowToChunk(row)
      if (chunkShortTerms(chunk, cleanKnowledgeText(chunk.content, chunk.fileName)).includes(term)) matches.add(Number(row.rowid))
    }
    const output = Array.from(matches)
    if (this.cachedTextMatches.size >= 64) this.cachedTextMatches.clear()
    this.cachedTextMatches.set(term, output)
    return output
  }

  /**
   * Bounded typo recovery for a term the corpus has never seen. Only terms of
   * five or more characters are corrected, only to a vocabulary term within
   * edit distance 1 (2 for nine or more characters), and the most frequent
   * such term wins. A term that exists is never "corrected".
   */
  suggestTerm(term: string): string | null {
    if (term.length < 5 || !/^[a-z][a-z0-9_]*$/.test(term)) return null
    const maxDistance = term.length >= 9 ? 2 : 1
    const prefix = term.slice(0, 2)
    const upper = `${prefix.slice(0, 1)}${String.fromCharCode(prefix.charCodeAt(1) + 1)}`
    const rows = asRows(prepare(
      this.db,
      `SELECT term, doc FROM knowledge_fts_vocab
       WHERE term >= ? AND term < ? AND length(term) BETWEEN ? AND ?
       LIMIT 20000`
    ).all(prefix, upper, term.length - maxDistance, term.length + maxDistance))
    let best: { term: string; doc: number; distance: number } | null = null
    for (const row of rows) {
      const candidate = String(row.term ?? '')
      if (candidate === term) return null
      const distance = boundedEditDistance(term, candidate, maxDistance)
      if (distance > maxDistance) continue
      const doc = Number(row.doc ?? 0)
      if (!best || distance < best.distance || (distance === best.distance && doc > best.doc)) {
        best = { term: candidate, doc, distance }
      }
    }
    return best?.term ?? null
  }

  private filterSql(filter: LocalSqlFilter, excludeMetadataOnly: boolean): { where: string[]; values: SqlValue[] } {
    const where: string[] = ['c.fts_state = 1']
    const values: SqlValue[] = []
    if (excludeMetadataOnly) where.push('c.metadata_only = 0')
    if (filter.sourceKinds?.length) {
      where.push(`c.source_kind IN (${filter.sourceKinds.map(() => '?').join(', ')})`)
      values.push(...filter.sourceKinds)
    }
    if (filter.extensions?.length) {
      where.push(`c.extension IN (${filter.extensions.map(() => '?').join(', ')})`)
      values.push(...filter.extensions.map((value) => value.toLowerCase()))
    }
    if (filter.pathContains) {
      where.push('instr(lower(c.file_path), ?) > 0')
      values.push(filter.pathContains.toLowerCase())
    }
    if (filter.before != null) {
      where.push('c.modified_at IS NOT NULL AND c.modified_at < ?')
      values.push(filter.before)
    }
    if (filter.after != null) {
      where.push('c.modified_at IS NOT NULL AND c.modified_at > ?')
      values.push(filter.after)
    }
    for (const tag of filter.tags ?? []) {
      where.push('instr(c.tags_text, ?) > 0')
      values.push(` ${tag.toLowerCase().replace(/^#/, '')} `)
    }
    return { where, values }
  }

  /**
   * Top candidates by FTS5 bm25. `required` terms must all appear; the rest
   * are optional. Returned chunks are prepared for the JavaScript scorer.
   */
  candidates(input: {
    optional: readonly string[]
    required: readonly string[]
    excluded?: readonly string[]
    filter: LocalSqlFilter
    limit: number
  }): KnowledgeChunk[] {
    const quote = (term: string) => `"${term.replace(/"/g, '""')}"`
    const allRequired = Array.from(new Set(input.required))
    const allOptional = Array.from(new Set(input.optional)).filter((term) => !allRequired.includes(term))
    const required = allRequired.filter((term) => !needsTextLookup(term))
    const optional = allOptional.filter((term) => !needsTextLookup(term))
    const requiredText = allRequired.filter(needsTextLookup)
    const requiredRows = requiredText.length > 0
      ? requiredText.map((term) => this.textMatches(term)).reduce((left, right) => {
          const present = new Set(right)
          return left.filter((rowid) => present.has(rowid))
        })
      : null
    if (requiredRows?.length === 0) return []
    const clauses: string[] = required.map(quote)
    // Optional terms stay in the expression even when a required term already
    // restricts the match, because bm25 ranks by every phrase it contains.
    if (optional.length > 0) {
      const disjunction = optional.map(quote).join(' OR ')
      clauses.push(required.length > 0 ? `(${disjunction} OR ${required.map(quote).join(' OR ')})` : disjunction)
    }
    const excluded = Array.from(new Set(input.excluded ?? [])).filter((term) => /^[a-z0-9_]{2,}$/.test(term))
    const match = clauses.length === 0 ? '' : `${clauses.length > 1 ? clauses.map((clause) => `(${clause})`).join(' AND ') : clauses[0]}${excluded.map((term) => ` NOT ${quote(term)}`).join('')}`
    const limit = Math.max(1, Math.min(4000, Math.trunc(input.limit)))
    const filter = this.filterSql(input.filter, true)
    const byRow = new Map<number, KnowledgeChunk>()
    const collect = (rows: Row[]) => {
      for (const row of rows) {
        const rowid = Number(row.rowid)
        if (byRow.has(rowid)) continue
        const chunk = rowToChunk(row)
        prepareChunkForScoring(chunk)
        byRow.set(rowid, chunk)
      }
    }
    if (match) {
      collect(asRows(prepare(
        this.db,
        `SELECT ${CHUNK_COLUMNS}
         FROM knowledge_fts f
         JOIN knowledge_chunks c ON c.rowid = f.rowid
         WHERE knowledge_fts MATCH ? AND ${filter.where.join(' AND ')}
         ${requiredRows ? 'AND c.rowid IN (SELECT value FROM json_each(?))' : ''}
         ORDER BY bm25(knowledge_fts)
         LIMIT ?`
      ).all(match, ...filter.values, ...(requiredRows ? [JSON.stringify(requiredRows)] : []), limit)))
    }
    // Rows found by their text join the pool even when no indexed word matches.
    // The caller applies required and excluded words to every candidate.
    const textRows = requiredRows
      ? (required.length === 0 ? [requiredRows] : [])
      : allOptional.filter(needsTextLookup).map((term) => this.textMatches(term))
    for (const rowids of textRows) {
      if (rowids.length === 0) continue
      collect(asRows(prepare(
        this.db,
        `SELECT ${CHUNK_COLUMNS} FROM knowledge_chunks c
         WHERE c.rowid IN (SELECT value FROM json_each(?)) AND ${filter.where.join(' AND ')}
         ORDER BY c.modified_at DESC, c.rowid
         LIMIT ?`
      ).all(JSON.stringify(rowids), ...filter.values, limit)))
    }
    return Array.from(byRow.values())
  }

  /** Structural browsing (tag:, ext:, path:, dates) without query terms. */
  filterOnly(filter: LocalSqlFilter, limit: number, includeMetadataOnly = true): KnowledgeChunk[] {
    const sql = this.filterSql(filter, !includeMetadataOnly)
    const rows = asRows(prepare(
      this.db,
      `SELECT ${CHUNK_COLUMNS}
       FROM knowledge_chunks c
       WHERE ${sql.where.join(' AND ')}
         AND c.rowid = (SELECT MIN(rowid) FROM knowledge_chunks x WHERE x.file_path = c.file_path)
       ORDER BY c.modified_at DESC, c.file_path ASC
       LIMIT ?`
    ).all(...sql.values, Math.max(1, Math.trunc(limit))))
    return rows.map((row) => {
      const chunk = rowToChunk(row)
      prepareChunkForScoring(chunk)
      return chunk
    })
  }

  chunksForFile(filePath: string): KnowledgeChunk[] {
    return asRows(prepare(
      this.db,
      `SELECT ${CHUNK_COLUMNS} FROM knowledge_chunks c WHERE c.file_path = ? ORDER BY c.start_line`
    ).all(filePath)).map(rowToChunk)
  }

  fileIsIndexed(filePath: string): boolean {
    return prepare(this.db, 'SELECT 1 AS present FROM knowledge_chunks WHERE file_path = ? LIMIT 1').get(filePath) != null
  }

  /** Files that now hold a passage with this exact text: a moved saved pointer. */
  pathsWithPassageHash(contentHash: string, limit = 5): string[] {
    return asRows(prepare(
      this.db,
      'SELECT DISTINCT file_path FROM knowledge_chunks WHERE content_hash = ? LIMIT ?'
    ).all(contentHash, limit)).map((row) => String(row.file_path ?? ''))
  }

  countsUnderRoot(root: string): { files: number; chunks: number } {
    const [lower, upper] = rootRange(root)
    const row = prepare(
      this.db,
      `SELECT COUNT(*) AS chunks, COUNT(DISTINCT file_path) AS files
       FROM knowledge_chunks WHERE file_path >= ? AND file_path < ?`
    ).get(lower, upper) as Row | undefined
    return { files: Number(row?.files ?? 0), chunks: Number(row?.chunks ?? 0) }
  }

  /** Chunk count outside a root, for applying the combined index cap. */
  countOutsideRoot(root: string): { files: number; chunks: number } {
    const total = this.stats()
    const inside = this.countsUnderRoot(root)
    const fileRow = prepare(this.db, 'SELECT COUNT(DISTINCT file_path) AS files FROM knowledge_chunks').get() as Row | undefined
    return { files: Number(fileRow?.files ?? 0) - inside.files, chunks: total.chunkCount - inside.chunks }
  }

  manifestUnderRoot(root: string): Map<string, ManifestRow> {
    const [lower, upper] = rootRange(root)
    const rows = asRows(prepare(
      this.db,
      'SELECT * FROM knowledge_files WHERE file_path >= ? AND file_path < ?'
    ).all(lower, upper))
    return new Map(rows.map((row) => [String(row.file_path ?? ''), rowToManifest(row)]))
  }

  indexedPathsUnderRoot(root: string): Set<string> {
    const [lower, upper] = rootRange(root)
    const paths = new Set<string>()
    for (const row of asRows(prepare(
      this.db,
      'SELECT DISTINCT file_path FROM knowledge_chunks WHERE file_path >= ? AND file_path < ?'
    ).all(lower, upper))) paths.add(String(row.file_path ?? ''))
    for (const row of asRows(prepare(
      this.db,
      'SELECT file_path FROM knowledge_files WHERE file_path >= ? AND file_path < ?'
    ).all(lower, upper))) paths.add(String(row.file_path ?? ''))
    return paths
  }

  private deleteFileRows(filePath: string): void {
    // Rows still awaiting the legacy backfill have no FTS entry to delete.
    const rowids = asRows(prepare(this.db, 'SELECT rowid FROM knowledge_chunks WHERE file_path = ? AND fts_state = 1').all(filePath))
    const deleteFts = prepare(this.db, 'DELETE FROM knowledge_fts WHERE rowid = ?')
    for (const row of rowids) deleteFts.run(Number(row.rowid))
    prepare(this.db, 'DELETE FROM knowledge_chunks WHERE file_path = ?').run(filePath)
  }

  /** Atomically replaces each listed file's chunks and manifest row. */
  writeFiles(files: readonly PendingFileWrite[]): { chunksWritten: number } {
    if (files.length === 0) return { chunksWritten: 0 }
    const timestamp = this.now()
    let chunksWritten = 0
    inTransaction(this.db, () => {
      const insertChunk = prepare(
        this.db,
        `INSERT INTO knowledge_chunks
          (id, file_path, file_name, content, start_line, end_line, indexed_at, metadata_json,
           resource_id, source_kind, extension, modified_at, metadata_only, tags_text,
           token_count, content_hash, fts_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      const insertFts = prepare(this.db, 'INSERT INTO knowledge_fts (rowid, terms) VALUES (?, ?)')
      const upsertManifest = prepare(
        this.db,
        `INSERT INTO knowledge_files
          (file_path, resource_id, file_name, size, modified_at, content_hash, extractor,
           source_kind, extension, indexed_bytes, status, error, chunk_count, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_path) DO UPDATE SET
           resource_id = excluded.resource_id, file_name = excluded.file_name, size = excluded.size,
           modified_at = excluded.modified_at, content_hash = excluded.content_hash,
           extractor = excluded.extractor, source_kind = excluded.source_kind,
           extension = excluded.extension, indexed_bytes = excluded.indexed_bytes,
           status = excluded.status, error = excluded.error, chunk_count = excluded.chunk_count,
           indexed_at = excluded.indexed_at`
      )
      for (const file of files) {
        const manifest = file.manifest
        let chunkCount = manifest.chunkCount
        if (file.chunks) {
          this.deleteFileRows(manifest.filePath)
          for (const chunk of file.chunks) {
            const contentHash = sha1(chunk.content)
            const searchContent = cleanKnowledgeText(chunk.content, manifest.fileName)
            const tokens = chunkScoringTokens({ fileName: manifest.fileName, metadata: chunk.metadata, searchContent })
            const result = insertChunk.run(
              stableChunkId(manifest.filePath, chunk.startLine, chunk.endLine, contentHash),
              manifest.filePath,
              manifest.fileName,
              chunk.content,
              chunk.startLine,
              chunk.endLine,
              timestamp,
              JSON.stringify(chunk.metadata),
              manifest.resourceId,
              chunk.metadata.sourceKind,
              (chunk.metadata.extension || '').toLowerCase(),
              chunk.metadata.modifiedAt,
              chunk.metadata.metadataOnly ? 1 : 0,
              tagsText(chunk.metadata.tags),
              tokens.length,
              contentHash
            ) as { lastInsertRowid?: number | bigint }
            insertFts.run(Number(result.lastInsertRowid), tokens.join(' '))
            chunksWritten += 1
          }
          chunkCount = file.chunks.length
        }
        upsertManifest.run(
          manifest.filePath,
          manifest.resourceId,
          manifest.fileName,
          manifest.size,
          manifest.modifiedAt,
          manifest.contentHash,
          manifest.extractor,
          manifest.sourceKind,
          manifest.extension,
          manifest.indexedBytes,
          manifest.status,
          manifest.error,
          chunkCount,
          timestamp
        )
      }
    })
    this.invalidateStats()
    return { chunksWritten }
  }

  /** Records a failed re-extraction while keeping the last good chunks. */
  markFileError(filePath: string, error: string): void {
    prepare(this.db, 'UPDATE knowledge_files SET error = ?, indexed_at = ? WHERE file_path = ?')
      .run(error.slice(0, 240), this.now(), filePath)
  }

  removeFiles(paths: readonly string[]): void {
    if (paths.length === 0) return
    inTransaction(this.db, () => {
      for (const path of paths) {
        this.deleteFileRows(path)
        prepare(this.db, 'DELETE FROM knowledge_files WHERE file_path = ?').run(path)
      }
    })
    this.invalidateStats()
  }

  /** Removes a root in bounded transactions so readers keep their turns. */
  async removeUnderRoot(root: string, yieldControl: () => Promise<void>): Promise<number> {
    const paths = Array.from(this.indexedPathsUnderRoot(root))
    for (let offset = 0; offset < paths.length; offset += 200) {
      this.removeFiles(paths.slice(offset, offset + 200))
      await yieldControl()
    }
    return paths.length
  }

  clearAll(): void {
    inTransaction(this.db, () => {
      this.db.exec("INSERT INTO knowledge_fts (knowledge_fts) VALUES ('delete-all');")
      this.db.exec('DELETE FROM knowledge_chunks;')
      this.db.exec('DELETE FROM knowledge_files;')
    })
    this.invalidateStats()
  }

  /**
   * Tokenizes up to `limit` legacy rows into FTS5 in one transaction. Returns
   * the number processed; zero means the backfill is complete.
   */
  backfillBatch(limit: number, resourceFor: (filePath: string) => { id: string; obsidian: boolean } | null): number {
    const rows = asRows(prepare(
      this.db,
      `SELECT rowid, id, file_path, file_name, content, start_line, end_line, metadata_json
       FROM knowledge_chunks WHERE fts_state = 0 LIMIT ?`
    ).all(Math.max(1, Math.trunc(limit))))
    if (rows.length === 0) return 0
    inTransaction(this.db, () => {
      const insertFts = prepare(this.db, 'INSERT INTO knowledge_fts (rowid, terms) VALUES (?, ?)')
      const update = prepare(
        this.db,
        `UPDATE knowledge_chunks SET resource_id = ?, source_kind = ?, extension = ?, modified_at = ?,
           metadata_only = ?, tags_text = ?, token_count = ?, content_hash = ?, metadata_json = ?, fts_state = 1
         WHERE rowid = ?`
      )
      for (const row of rows) {
        const chunk = rowToChunk(row)
        const resource = resourceFor(chunk.filePath)
        const metadata = {
          ...chunk.metadata,
          sourceKind: chunk.metadata?.sourceKind ?? classifySourceKind(chunk.fileName, resource?.obsidian ?? false),
          extension: chunk.metadata?.extension ?? extname(chunk.fileName).toLowerCase(),
        }
        const searchContent = cleanKnowledgeText(chunk.content, chunk.fileName)
        const tokens = chunkScoringTokens({ fileName: chunk.fileName, metadata, searchContent })
        insertFts.run(Number(row.rowid), tokens.join(' '))
        update.run(
          resource?.id ?? null,
          metadata.sourceKind,
          metadata.extension,
          metadata.modifiedAt ?? null,
          metadata.metadataOnly ? 1 : 0,
          tagsText(metadata.tags),
          tokens.length,
          sha1(chunk.content),
          JSON.stringify(metadata),
          Number(row.rowid)
        )
      }
    })
    this.invalidateStats()
    return rows.length
  }
}

/** Levenshtein distance with an early exit once `limit` is exceeded. */
export function boundedEditDistance(left: string, right: string, limit: number): number {
  if (Math.abs(left.length - right.length) > limit) return limit + 1
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i++) {
    const current = [i]
    let rowMinimum = i
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      // Adjacent transposition ("teh" → "the") counts as one edit.
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        value = Math.min(value, (i > 2 && j > 2 ? previous[j - 2] : Math.max(i, j) - 2) + 1)
      }
      current[j] = value
      rowMinimum = Math.min(rowMinimum, value)
    }
    if (rowMinimum > limit) return limit + 1
    previous = current
  }
  return previous[right.length]
}

// ---------------------------------------------------------------------------
// Incremental refresh
// ---------------------------------------------------------------------------

export type RefreshProgress = {
  phase: 'walking' | 'removing' | 'done'
  filesSeen: number
  filesChanged: number
  filesUnchanged: number
  chunksWritten: number
  filesRemoved: number
}

export type RefreshResult = IndexDirectoryResult & {
  changedFiles: number
  unchangedFiles: number
  removedFiles: number
  failedFiles: number
  chunkCount: number
  durationMs: number
}

const yieldToEventLoop = () => new Promise<void>((resolveYield) => setTimeout(resolveYield, 0))

/**
 * Refreshes one root against its file manifest. Unchanged files (same size,
 * mtime, and index format) are not re-read; changed files are re-extracted and
 * replaced atomically in batches of at most `batchFiles` files or
 * `batchChunks` chunks, yielding to the event loop after each commit. Files
 * absent from a complete walk are removed. An aborted walk keeps every
 * committed batch and skips removal, so the next refresh resumes cheaply.
 */
export async function refreshResource(store: LocalIndexStore, options: {
  root: string
  resourceId: string
  excludedPatterns?: string[]
  signal: AbortSignal
  limits: { maxFiles: number; maxChunks: number }
  batchFiles?: number
  batchChunks?: number
  onProgress?: (progress: RefreshProgress) => void
  now?: () => number
}): Promise<RefreshResult> {
  const now = options.now ?? Date.now
  const startedAt = now()
  const batchFiles = options.batchFiles ?? 48
  const batchChunks = options.batchChunks ?? 2400
  const obsidian = await isObsidianRoot(options.root)
  const manifest = store.manifestUnderRoot(options.root)
  const previouslyIndexed = store.indexedPathsUnderRoot(options.root)
  const counters: WalkCounters = { skippedSensitiveFiles: 0, skippedUnreadableFiles: 0, skippedExcludedFiles: 0, skippedSymlinks: 0 }
  const seen = new Set<string>()
  const formatCounts: Record<string, number> = {}
  const progress: RefreshProgress = { phase: 'walking', filesSeen: 0, filesChanged: 0, filesUnchanged: 0, chunksWritten: 0, filesRemoved: 0 }
  let pending: PendingFileWrite[] = []
  let pendingChunks = 0
  let fileCount = 0
  let chunkCount = 0
  let indexedBytes = 0
  let latestModifiedAt = 0
  let noteCount = 0
  let documentCount = 0
  let codeFileCount = 0
  let metadataFileCount = 0
  let skippedLargeFiles = 0
  let failedFiles = 0
  let capped = false

  const account = (kind: IndexedSourceKind | null, extension: string | null, metadataOnly: boolean, size: number, modifiedAt: number, chunks: number) => {
    fileCount += 1
    chunkCount += chunks
    indexedBytes += size
    latestModifiedAt = Math.max(latestModifiedAt, modifiedAt)
    if (kind === 'note') noteCount += 1
    if (kind === 'document') documentCount += 1
    if (kind === 'code') codeFileCount += 1
    if (metadataOnly) metadataFileCount += 1
    const format = extension || '(none)'
    formatCounts[format] = (formatCounts[format] ?? 0) + 1
  }

  const flush = async () => {
    if (pending.length === 0) return
    const { chunksWritten } = store.writeFiles(pending)
    progress.chunksWritten += chunksWritten
    pending = []
    pendingChunks = 0
    options.onProgress?.({ ...progress })
    await yieldToEventLoop()
  }

  for await (const file of walkKnowledgeFiles(options.root, { signal: options.signal, excludedPatterns: options.excludedPatterns, counters })) {
    progress.filesSeen += 1
    const previous = manifest.get(file.fullPath)
    const unchanged = previous != null &&
      previous.size === file.size &&
      previous.modifiedAt === file.modifiedAt &&
      previous.extractor !== null &&
      previous.status !== 'error'
    if (unchanged) {
      if (fileCount >= options.limits.maxFiles || chunkCount + previous.chunkCount > options.limits.maxChunks) {
        capped = true
        break
      }
      seen.add(file.fullPath)
      progress.filesUnchanged += 1
      if (previous.chunkCount > 0) {
        account(previous.sourceKind, previous.extension, previous.status === 'metadata', previous.indexedBytes, file.modifiedAt, previous.chunkCount)
      }
      if (progress.filesSeen % 500 === 0) {
        options.onProgress?.({ ...progress })
        await yieldToEventLoop()
      }
      continue
    }

    if (fileCount >= options.limits.maxFiles || chunkCount >= options.limits.maxChunks) {
      capped = true
      break
    }
    const extracted = await extractKnowledgeFile(file, obsidian)
    options.signal.throwIfAborted()
    if (extracted.skippedLarge) skippedLargeFiles += 1
    if (extracted.extractionFailed) {
      counters.skippedUnreadableFiles += 1
      // Keep the last good extraction instead of replacing it with a stub.
      if (previous && previous.status === 'indexed' && previous.chunkCount > 0) {
        failedFiles += 1
        seen.add(file.fullPath)
        store.markFileError(file.fullPath, 'extraction failed; kept previous indexed text')
        account(previous.sourceKind, previous.extension, false, previous.indexedBytes, previous.modifiedAt ?? file.modifiedAt, previous.chunkCount)
        continue
      }
    }
    const chunks = chunkText(extracted.text, 1100, 180, file.fileName)
    const admitted = chunks.slice(0, Math.max(0, options.limits.maxChunks - chunkCount))
    if (admitted.length < chunks.length) capped = true
    const contentHash = sha1(`${LOCAL_INDEX_FORMAT}\0${extracted.text}`)
    const status: ManifestRow['status'] = admitted.length === 0 ? 'empty' : extracted.metadata.metadataOnly ? 'metadata' : 'indexed'
    const manifestRow: PendingFileWrite['manifest'] = {
      filePath: file.fullPath,
      resourceId: options.resourceId,
      fileName: file.fileName,
      size: file.size,
      modifiedAt: file.modifiedAt,
      contentHash,
      extractor: extracted.metadata.extractor,
      sourceKind: extracted.metadata.sourceKind,
      extension: extracted.metadata.extension,
      indexedBytes: file.size,
      status,
      error: extracted.extractionFailed ? 'extraction failed; metadata only' : null,
      chunkCount: admitted.length,
    }
    seen.add(file.fullPath)
    const sameText = previous?.contentHash === contentHash && previous.chunkCount === admitted.length && previouslyIndexed.has(file.fullPath)
    if (sameText) {
      progress.filesUnchanged += 1
      pending.push({ manifest: manifestRow })
    } else {
      progress.filesChanged += 1
      pending.push({ manifest: manifestRow, chunks: admitted.map((chunk) => ({ ...chunk, metadata: extracted.metadata })) })
      pendingChunks += admitted.length
    }
    if (admitted.length > 0) {
      account(extracted.metadata.sourceKind, extracted.metadata.extension, extracted.metadata.metadataOnly, file.size, file.modifiedAt, admitted.length)
    }
    if (pending.length >= batchFiles || pendingChunks >= batchChunks) await flush()
    if (capped) break
  }
  options.signal.throwIfAborted()
  await flush()

  // Removal only follows a walk that finished or stopped at the cap, so an
  // aborted refresh never deletes files it simply had not reached yet.
  progress.phase = 'removing'
  const stale = Array.from(previouslyIndexed).filter((path) => !seen.has(path))
  for (let offset = 0; offset < stale.length; offset += 200) {
    options.signal.throwIfAborted()
    store.removeFiles(stale.slice(offset, offset + 200))
    progress.filesRemoved += Math.min(200, stale.length - offset)
    await yieldToEventLoop()
  }
  progress.phase = 'done'
  options.onProgress?.({ ...progress })

  return {
    chunks: [],
    fileCount,
    chunkCount,
    indexedBytes,
    latestModifiedAt,
    noteCount,
    documentCount,
    codeFileCount,
    metadataFileCount,
    formatCounts,
    obsidian,
    capped,
    skippedLargeFiles,
    skippedSensitiveFiles: counters.skippedSensitiveFiles,
    skippedUnreadableFiles: counters.skippedUnreadableFiles,
    changedFiles: progress.filesChanged,
    unchangedFiles: progress.filesUnchanged,
    removedFiles: progress.filesRemoved,
    failedFiles,
    durationMs: now() - startedAt,
  }
}
