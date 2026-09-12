import type { RecallCandidate } from '../shared/library-types'

const requestsPrimaryEvidence = (query: string) => /\b(?:authoritative scientific|normative|RFC requirement|original papers|first.party|official.{0,100}(?:post|page|record))\b/i.test(query)
const isEvaluationArtifact = (path: string) => /(?:\.(?:test|spec)\.[^.]+$|(?:^|\/)(?:__tests__|fixtures|e2e|validation|benchmarks)(?:\/|$)|(?:correctness.corpus|release.candidate.report|citation.diagnosis|handoff))/i.test(path)
const requestsEvaluation = (query: string) => /\b(?:tests?|testing|fixtures?|benchmark|diagnosis|handoff|release candidate report)\b/i.test(query)

/** A source request for published primary evidence must not be answered from
 * executable examples or evaluation fixtures that repeat the question/gold
 * answer. Those remain searchable for ordinary code and debugging queries. */
export function admitsLocalEvidence(query: string, source: { fileName: string; filePath: string }): boolean {
  if (isEvaluationArtifact(source.filePath) && !requestsEvaluation(query)) return false
  const primary = requestsPrimaryEvidence(query)
  if (!primary) return true
  // An explicit request for public primary records does not invite unrelated
  // private notes. Retain local evidence when the user asks about their vault,
  // saved material, or local project's implementation.
  if (!/\b(?:my|our|saved|vault|clipping|KeepIndex|local (?:document|project|implementation))\b/i.test(query)) return false
  if (!/\.(?:md|mdx|txt|rst|pdf|docx|odt|rtf|epub|html?)$/i.test(source.fileName)) return false
  return !/(?:^|\/)(?:__tests__|fixtures|e2e|validation|benchmarks)(?:\/|$)|(?:correctness.corpus|release.candidate.report|citation.diagnosis|handoff)/i.test(source.filePath)
}

/** Saving an excerpt does not turn an evaluation fixture into primary evidence.
 * Keep actual saved web excerpts available, but synthesized answers and notes
 * are not published primary records unless the user asks to inspect them. */
export function admitsSavedEvidence(query: string, source: Pick<RecallCandidate, 'type' | 'title' | 'filePath'>): boolean {
  if (isEvaluationArtifact(source.filePath || source.title) && !requestsEvaluation(query)) return false
  if (source.filePath && !admitsLocalEvidence(query, { fileName: source.filePath.split('/').pop() || source.title, filePath: source.filePath })) return false
  return !requestsPrimaryEvidence(query) || source.type === 'saved-excerpt' || /\b(?:my|our|saved|note|clipping)\b/i.test(query)
}
