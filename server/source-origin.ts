/**
 * Detects when a local note is a saved copy (a web clipping) of a page that is
 * also in the live web pack. Such a pair shares one origin: it can show how a
 * page changed, but it is never independent corroboration.
 */

const SOURCE_KEYS = /^(?:source|url|source_url|sourceurl|link|original|origin|clipped_from)\s*:\s*(.+)$/im
const MIN_SLUG_LENGTH = 8

/** The http(s) URL a note's frontmatter names as its origin, if any. */
export function extractSourceUrl(text: string): string | undefined {
  const frontmatter = /^\uFEFF?---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(text)?.[1]
  if (!frontmatter) return undefined
  const value = SOURCE_KEYS.exec(frontmatter)?.[1]?.trim().replace(/^["'<]|["'>]$/g, '')
  const url = /https?:\/\/[^\s"'<>\])]+/i.exec(value ?? '')?.[0]
  if (!url) return undefined
  try {
    return new URL(url).href
  } catch {
    return undefined
  }
}

const TRACKING_PARAM = /^(?:utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i

function urlParts(raw: string): { host: string; path: string; query: string; slug: string } | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const path = url.pathname.replace(/\/+$/, '').toLowerCase() || '/'
    // The query identifies the page on many sites (?id=, ?v=, ?title=), so it
    // is part of identity; only tracking parameters are dropped.
    const query = [...url.searchParams.entries()]
      .filter(([key]) => !TRACKING_PARAM.test(key))
      .map(([key, value]) => `${key}=${value}`)
      .sort()
      .join('&')
    const slug = path.split('/').filter(Boolean).pop() ?? ''
    return { host: url.hostname.toLowerCase().replace(/^www\./, ''), path, query, slug }
  } catch {
    return null
  }
}

/** A final path segment specific enough to identify one article: several
 * words, mostly letters, no query doing the identifying. */
function isDescriptiveSlug(slug: string): boolean {
  const words = slug.replace(/\.[a-z0-9]{1,5}$/, '').split(/[-_]+/).filter(Boolean)
  return slug.length >= MIN_SLUG_LENGTH && words.length >= 3 && words.every((word) => /^[a-z][a-z0-9]*$/.test(word))
}

export type OriginMatch = 'exact' | 'moved'

/** exact: same host, path and identifying query. moved: same host and the
 * same descriptive article slug under a different section, with no query. */
export function matchOrigin(savedUrl: string, webUrl: string): OriginMatch | null {
  const saved = urlParts(savedUrl)
  const live = urlParts(webUrl)
  if (!saved || !live || saved.host !== live.host) return null
  if (saved.path === live.path) return saved.query === live.query ? 'exact' : null
  if (!saved.query && !live.query && saved.slug === live.slug && isDescriptiveSlug(saved.slug)) return 'moved'
  return null
}

export type SameOriginPair = { webIndex: number; match: OriginMatch; savedUrl: string }

/** For each local source, the first web source it is a saved copy of. */
export function pairSameOrigin(
  localOrigins: ReadonlyArray<string | undefined>,
  webUrls: readonly string[],
): Map<number, SameOriginPair> {
  const pairs = new Map<number, SameOriginPair>()
  localOrigins.forEach((savedUrl, localIndex) => {
    if (!savedUrl) return
    for (const [webIndex, webUrl] of webUrls.entries()) {
      const match = matchOrigin(savedUrl, webUrl)
      if (match) {
        pairs.set(localIndex, { webIndex, match, savedUrl })
        return
      }
    }
  })
  return pairs
}

export function describeSameOrigin(pair: SameOriginPair): string {
  return `saved copy of web source [${pair.webIndex + 1}]${pair.match === 'moved' ? '; the page has since moved to that address' : ''}`
}

export const SAME_ORIGIN_RULE = 'A local source marked as a saved copy of a web source shares that page\'s origin. Never present the pair as independent corroboration; say so once. Use the saved copy to report what changed or what may be stale.'
