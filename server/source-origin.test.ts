import { describe, expect, it } from 'bun:test'
import { describeSameOrigin, extractSourceUrl, matchOrigin, pairSameOrigin } from './source-origin'

describe('note origin', () => {
  it('reads the source URL a web clipper writes into frontmatter', () => {
    expect(extractSourceUrl('---\ntitle: "Building effective agents"\nsource: "https://www.example.com/research/building-effective-agents"\ncreated: 2024-12-25\n---\n# Body'))
      .toBe('https://www.example.com/research/building-effective-agents')
  })

  it('ignores URLs in the body and notes without frontmatter', () => {
    expect(extractSourceUrl('# Title\nsource: https://example.com/page')).toBeUndefined()
    expect(extractSourceUrl('---\ntitle: Notes\n---\nSee https://example.com/page')).toBeUndefined()
  })
})

describe('origin matching', () => {
  it('matches the same page across www, trailing slashes and tracking parameters', () => {
    expect(matchOrigin('https://www.example.com/blog/building-effective-agents/', 'https://example.com/blog/building-effective-agents?utm_source=x')).toBe('exact')
  })

  it('recognizes a page that moved to another section of the same site', () => {
    expect(matchOrigin('https://example.com/research/building-effective-agents', 'https://example.com/engineering/building-effective-agents')).toBe('moved')
  })

  it('keeps identifying query strings and ignores tracking parameters', () => {
    expect(matchOrigin('https://news.ycombinator.com/item?id=1', 'https://news.ycombinator.com/item?id=2')).toBeNull()
    expect(matchOrigin('https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/watch?v=xyz')).toBeNull()
    expect(matchOrigin('https://en.wikipedia.org/w/index.php?title=Late_chunking', 'https://en.wikipedia.org/w/index.php?title=Chunking')).toBeNull()
    expect(matchOrigin('https://news.ycombinator.com/item?id=1&utm_source=x', 'https://news.ycombinator.com/item?id=1')).toBe('exact')
  })

  it('does not call a page moved on a short, single-word, numeric or query-identified slug', () => {
    expect(matchOrigin('https://example.com/2024/documentation', 'https://example.com/2025/documentation')).toBeNull()
    expect(matchOrigin('https://example.com/a/12345678-90', 'https://example.com/b/12345678-90')).toBeNull()
    expect(matchOrigin('https://example.com/a/building-effective-agents?lang=en', 'https://example.com/b/building-effective-agents')).toBeNull()
  })

  it('does not pair generic final segments, other hosts, or unrelated pages', () => {
    expect(matchOrigin('https://example.com/a/index', 'https://example.com/b/index')).toBeNull()
    expect(matchOrigin('https://example.com/research/building-effective-agents', 'https://mirror.example.org/research/building-effective-agents')).toBeNull()
    expect(matchOrigin('https://example.com/research/building-effective-agents', 'https://example.com/research/other-topic-entirely')).toBeNull()
  })
})

describe('pairing local and web sources', () => {
  it('pairs each saved copy with the first live source of the same origin', () => {
    const pairs = pairSameOrigin(
      [undefined, 'https://example.com/research/building-effective-agents'],
      ['https://other.example/page', 'https://example.com/engineering/building-effective-agents'],
    )
    expect([...pairs.entries()]).toEqual([[1, { webIndex: 1, match: 'moved', savedUrl: 'https://example.com/research/building-effective-agents' }]])
    expect(describeSameOrigin(pairs.get(1)!)).toBe('saved copy of web source [2]; the page has since moved to that address')
  })
})

describe('reading a note head for its origin', () => {
  it('reads real notes inside a registered root and refuses symlinks and outside files', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { __test__ } = await import('./index')
    const base = mkdtempSync(join(tmpdir(), 'keepindex-origin-'))
    try {
      const root = join(base, 'vault')
      const outside = join(base, 'outside')
      mkdirSync(root)
      mkdirSync(outside)
      const head = (url: string) => `---\nsource: ${url}\n---\n# Note\n`
      writeFileSync(join(root, 'clip.md'), head('https://example.com/guides/building-effective-agents'))
      writeFileSync(join(outside, 'secret.md'), head('https://example.com/private/outside-root-page'))
      symlinkSync(join(outside, 'secret.md'), join(root, 'link.md'))
      __test__.setKnowledgeResources([{ id: 'r', path: root, label: 'vault' } as never])
      const later = 'A later excerpt without frontmatter.'
      expect(await __test__.resolveLocalOrigin({ filePath: join(root, 'clip.md'), content: later })).toBe('https://example.com/guides/building-effective-agents')
      expect(await __test__.resolveLocalOrigin({ filePath: join(root, 'link.md'), content: later })).toBeUndefined()
      expect(await __test__.resolveLocalOrigin({ filePath: join(outside, 'secret.md'), content: later })).toBeUndefined()
    } finally {
      __test__.setKnowledgeResources([])
      rmSync(base, { recursive: true, force: true })
    }
  })
})
