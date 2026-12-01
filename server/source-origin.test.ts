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
  it('matches the same page across www, trailing slashes and query strings', () => {
    expect(matchOrigin('https://www.example.com/blog/building-effective-agents/', 'https://example.com/blog/building-effective-agents?utm=x')).toBe('exact')
  })

  it('recognizes a page that moved to another section of the same site', () => {
    expect(matchOrigin('https://example.com/research/building-effective-agents', 'https://example.com/engineering/building-effective-agents')).toBe('moved')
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
