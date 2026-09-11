export type ExportOptions = {
  format: 'markdown' | 'json'
  ids?: string[]
  collectionId?: string | null
  provenance?: boolean
  excerpts?: boolean
  notes?: boolean
  trail?: boolean
  localPaths?: boolean
}

export type ExportPreview = {
  items: number
  notes: number
  excerpts: number
  localPaths: number
  historyUrls: number
  trails: number
  failedDrafts: number
}

function exportParams(options: ExportOptions): URLSearchParams {
  const params = new URLSearchParams()
  params.set('format', options.format)
  if (options.ids?.length) params.set('ids', options.ids.join(','))
  if (options.collectionId) params.set('collection', options.collectionId)
  for (const key of ['provenance', 'excerpts', 'notes', 'trail', 'localPaths'] as const) {
    if (options[key] === false) params.set(key, 'false')
  }
  return params
}

/** What an export would contain, shown before anything leaves the app. */
export async function previewLibraryExport(options: ExportOptions): Promise<ExportPreview> {
  const response = await fetch(`/api/library/export/preview?${exportParams(options)}`)
  if (!response.ok) throw new Error('Could not prepare the export preview.')
  return ((await response.json()) as { preview: ExportPreview }).preview
}

export async function downloadLibraryExport(options: ExportOptions): Promise<void> {
  const response = await fetch(`/api/library/export?${exportParams(options)}`)
  if (!response.ok) throw new Error('Export failed. Nothing was written.')
  const disposition = response.headers.get('Content-Disposition') ?? ''
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `keepindex-collections.${options.format === 'markdown' ? 'md' : 'json'}`
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}

export async function importLibraryFile(file: File): Promise<{ imported: number; skipped: number; variants: number; collections: number }> {
  if (file.size > 20_000_000) throw new Error('This file is larger than the 20 MB import limit.')
  let payload: unknown
  try {
    payload = JSON.parse(await file.text())
  } catch {
    throw new Error('This is not a KeepIndex Collections export (invalid JSON).')
  }
  const response = await fetch('/api/library/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await response.json().catch(() => ({})) as { error?: string; imported?: number; skipped?: number; variants?: number; collections?: number }
  if (!response.ok) throw new Error(data.error ?? 'Import failed. Nothing was changed.')
  return { imported: data.imported ?? 0, skipped: data.skipped ?? 0, variants: data.variants ?? 0, collections: data.collections ?? 0 }
}
