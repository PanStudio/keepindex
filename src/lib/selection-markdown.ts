import type { SaveCapture } from '../../shared/library-policy'

const BLOCK_SELECTOR = '[data-md-start]'

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/**
 * Maps the current browser selection inside `container` back to the Markdown
 * that produced it. Selection is widened to whole rendered blocks (paragraphs,
 * list items, table, code block, heading), so structure and citations survive.
 * `partial` reports when the widened passage is larger than what was selected.
 */
export function captureMarkdownSelection(container: HTMLElement | null, markdown: string): SaveCapture['selection'] | null {
  if (!container || typeof window === 'undefined') return null
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) return null
  const selectedText = selection.toString()
  if (normalize(selectedText).length < 3) return null
  const blocks = Array.from(container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))
    .filter((element) => range.intersectsNode(element))
  const outermost = blocks.filter((element) => !blocks.some((other) => other !== element && other.contains(element)))
  if (outermost.length === 0) return null
  const starts = outermost.map((element) => Number(element.dataset.mdStart))
  const ends = outermost.map((element) => Number(element.dataset.mdEnd))
  if (starts.some((value) => !Number.isFinite(value)) || ends.some((value) => !Number.isFinite(value))) return null
  const start = Math.min(...starts)
  const end = Math.max(...ends)
  if (end <= start || end > markdown.length) return null
  const passage = markdown.slice(start, end).trim()
  if (!passage) return null
  const blockText = normalize(outermost.map((element) => element.textContent ?? '').join(' '))
  return {
    markdown: passage,
    text: selectedText.slice(0, 20_000),
    partial: blockText.length > normalize(selectedText).length + 2,
    blockCount: outermost.length,
  }
}
