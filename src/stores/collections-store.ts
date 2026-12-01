/**
 * v1.1 saved-answer shape and helpers. Saved knowledge now lives in the
 * server-side Collections library (see library-store.ts); these helpers remain
 * for reading browser-persisted v1.1 saves during migration.
 */
import type { KnowledgeSource, Source } from './app-store'

export interface CollectionItem {
  id: string
  query: string
  answer: string
  sources: Source[]
  localSources?: KnowledgeSource[]
  researchPlan?: string[]
  mode: 'ai' | 'search' | 'research'
  createdAt: number
}

function compactSnapshotText(value: string, max: number): string {
  const compacted = value.replace(/\s+/g, ' ').trim()
  return compacted.length > max ? `${compacted.slice(0, max)}…` : compacted
}

export function formatSearchCollectionSnapshot(
  query: string,
  results: CollectionItem['sources']
): string {
  const entries = results.slice(0, 50).map((source, index) => [
    `## ${index + 1}. ${compactSnapshotText(source.title || source.url, 240)}`,
    source.filePath ? `File: ${source.filePath}` : `URL: ${source.url}`,
    compactSnapshotText(source.snippet, 1_000),
  ].filter(Boolean).join('\n'))
  return [
    `# Search snapshot: ${compactSnapshotText(query, 500)}`,
    `Saved ${results.length} fused result${results.length === 1 ? '' : 's'} from web and private sources.`,
    ...entries,
  ].join('\n\n')
}

export function collectionMatchesSearch(item: CollectionItem, input: string): boolean {
  const needle = input.trim().toLocaleLowerCase()
  if (!needle) return true
  return [
    item.query,
    item.answer,
    ...item.sources.flatMap((source) => [source.title, source.snippet, source.url]),
    ...(item.localSources ?? []).flatMap((source) => [source.fileName, source.content, source.filePath]),
  ].some((value) => value.toLocaleLowerCase().includes(needle))
}
