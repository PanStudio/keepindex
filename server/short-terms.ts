/**
 * Terms the full-text index cannot hold: a single letter (C, R), a letter with
 * a sign (C++, C#) and two letters joined by a sign (I/O, R&D). The index keeps
 * words of two or more letters, so these are read from the stored note text at
 * search time. That needs no index rebuild and works on every existing index.
 *
 * The rules describe shapes. They are not a list of known names.
 */

const SIGNED = /(?<![A-Za-z0-9_])[A-Za-z](?:\+{1,2}|#)(?![A-Za-z0-9_+#])/g
// Not part of a path such as /a/b/ or a/b.txt.
const JOINED = /(?<![A-Za-z0-9_/&\\.])[A-Za-z][/&][A-Za-z](?![A-Za-z0-9_/&\\+#]|\.[A-Za-z0-9])/g
// Not part of a contraction, abbreviation, path, drive name or hyphenated word.
const LETTER = /(?<![A-Za-z0-9_'’.\\/&+#-])[A-Za-z](?![A-Za-z0-9_'’\\/&+#-]|\.[A-Za-z0-9]|:[\\/])/g

/** Joined pairs that are ordinary shorthand, not a subject. */
const SHORTHAND = new Set(['n/a', 'w/o', 'c/o', 'b/c', 'y/n'])

/** `I/O` and `IO` are one term; `R&D` stays itself because `rd` means road. */
const joinedTerm = (text: string) => text.toLowerCase().replace('/', '')

function isListMarker(text: string, index: number): boolean {
  const next = text[index + 1]
  if (next === ')' && text[index - 1] === '(') return true
  return (next === ')' || next === '.') && /(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, index - 40), index))
}

/** Every short term in a note, repeated as often as it appears. */
export function shortTermsInText(text: string): string[] {
  const terms: string[] = []
  for (const match of text.matchAll(SIGNED)) terms.push(match[0].toLowerCase())
  for (const match of text.matchAll(JOINED)) terms.push(joinedTerm(match[0]))
  for (const match of text.matchAll(LETTER)) {
    // A lone lowercase letter in a note is nearly always a variable or a typo.
    if (/[B-HJ-Z]/.test(match[0]) && !isListMarker(text, match.index)) terms.push(match[0].toLowerCase())
  }
  return terms
}

export type ShortQueryTerm = {
  term: string
  /** As the person typed it. */
  text: string
  /** `C++`, `C#`, `R`: the subject itself. `I/O` and a lowercase letter are ordinary words. */
  identity: boolean
}

export function shortTermsInQuery(query: string): ShortQueryTerm[] {
  const found: ShortQueryTerm[] = []
  const add = (term: string, text: string, identity: boolean) => {
    if (!found.some((entry) => entry.term === term)) found.push({ term, text, identity })
  }
  for (const match of query.matchAll(SIGNED)) add(match[0].toLowerCase(), match[0], true)
  for (const match of query.matchAll(JOINED)) {
    if (!SHORTHAND.has(match[0].toLowerCase())) add(joinedTerm(match[0]), match[0], false)
  }
  for (const match of query.matchAll(LETTER)) {
    if (/[ai]/i.test(match[0])) continue
    // "J. Smith" and "John D Smith" carry an initial, not a subject.
    const before = query.slice(0, match.index)
    const after = query.slice(match.index + 1)
    if (/^\.\s+[A-Z]/.test(after) || (/[A-Z][a-z]+\s+$/.test(before) && /^\s+[A-Z][a-z]/.test(after))) continue
    add(match[0].toLowerCase(), match[0], /[A-Z]/.test(match[0]))
  }
  return found
}

/** True when some or all uses of the term are missing from the full-text index. */
export function needsTextLookup(term: string): boolean {
  return /^(?:[a-z]|[a-z]{2}|[a-z](?:\+{1,2}|#)|[a-z]&[a-z])$/.test(term)
}

/** A cheap SQLite GLOB that keeps every text the exact rules could accept. */
export function textLookupGlob(term: string): string {
  const anyCase = (letter: string) => `[${letter}${letter.toUpperCase()}]`
  if (term.length === 1) return `*[^A-Za-z0-9_]${term.toUpperCase()}[^A-Za-z0-9_]*`
  if (/^[a-z]{2}$/.test(term)) return `*${anyCase(term[0])}/${anyCase(term[1])}*`
  if (term[1] === '&') return `*${anyCase(term[0])}&${anyCase(term[2])}*`
  return `*${anyCase(term[0])}${term.slice(1)}*`
}

/**
 * Words that frame a question about one's own notes. They may break a tie
 * between notes, but they never decide whether a note is about the question.
 */
const FRAMING_WORDS = new Set([
  'my', 'me', 'mine', 'we', 'our', 'ours', 'us', 'he', 'she', 'his', 'her', 'him', 'am', 'been', 'being',
  'about', 'into', 'any', 'anything', 'some', 'something', 'everything', 'all', 'also', 'just', 'please',
  'did', 'done', 'doing', 'has', 'have', 'had', 'having', 'got', 'get', 'should', 'would', 'could', 'may', 'might', 'must',
  'say', 'says', 'said', 'tell', 'show', 'give', 'find', 'remind', 'know', 'want', 'wanted', 'need', 'make', 'use', 'using',
  'write', 'wrote', 'written', 'note', 'notes', 'noted', 'saved', 'much', 'many', 'so', 'than', 'not', 'no',
])

/** Splits query words into the subject and its framing. A query of framing alone keeps all of it. */
export function splitFraming(tokens: readonly string[]): { content: string[]; framing: string[] } {
  const content = tokens.filter((token) => !FRAMING_WORDS.has(token))
  return content.length > 0
    ? { content, framing: tokens.filter((token) => FRAMING_WORDS.has(token)) }
    : { content: [...tokens], framing: [] }
}

/**
 * Puts back what a compacted query lost from the question it came from: short
 * terms, and the capitals that mark a name.
 */
export function restoreQuerySubject(original: string, derived: string): string {
  if (original.includes(derived)) return derived
  const names = new Map<string, string>()
  for (const match of original.matchAll(/(?<=\S\s+)[A-Z][A-Za-z0-9_]+/g)) names.set(match[0].toLowerCase(), match[0])
  const named = derived.replace(/[a-z0-9_]+/g, (word) => names.get(word) ?? word)
  const present = new Set(shortTermsInQuery(named).map((entry) => entry.term))
  const missing = shortTermsInQuery(original).filter((entry) => !present.has(entry.term)).map((entry) => entry.text)
  return [named, ...missing].join(' ')
}
