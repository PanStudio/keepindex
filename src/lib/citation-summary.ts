/**
 * What the citation check found, in words that claim no more than it did. It
 * counts claims that carry a citation. It does not judge the cited text.
 */
export function citationSummary(coveragePct: number, onlyLocalSources: boolean): string {
  return `Citations on ${coveragePct}% of claims. KeepIndex did not check that these ${onlyLocalSources ? 'notes' : 'sources'} answer your question.`
}
