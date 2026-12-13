/** Message for a failed query-record fetch, carrying the server's error text when one was received. */
export function recordFetchFailure(id: string, status: number, streamError: string | null): string {
  return `${id}: query record HTTP ${status}${streamError ? ` (server: ${streamError})` : ''}`
}
