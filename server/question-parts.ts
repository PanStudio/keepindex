/** Splits a multi-part question into its own sentences so synthesis can be
 * told to answer each one. Pure text segmentation: no model call, no rewording. */
const MAX_PARTS = 8
const MAX_PART_CHARS = 400

export function extractQuestionParts(query: string): string[] {
  const normalized = query.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const sentences = normalized
    .split(/(?<=[?.!;])\s+(?=[A-Z0-9"“(])/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 12)
  if (sentences.length < 2) return []
  return sentences.slice(0, MAX_PARTS).map((part) => part.length > MAX_PART_CHARS ? `${part.slice(0, MAX_PART_CHARS - 1)}…` : part)
}

export function formatQuestionParts(query: string): string {
  const parts = extractQuestionParts(query)
  if (parts.length === 0) return ''
  return `Parts to answer, in order:\n${parts.map((part, index) => `${index + 1}. ${part}`).join('\n')}\n`
}
