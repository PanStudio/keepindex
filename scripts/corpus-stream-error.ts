/** Wrap a stream failure so it carries the server's error text when one was received. */
export function streamFailure(id: string, serverError: string | null, cause: unknown): unknown {
  return serverError ? new Error(`${id}: stream failed (server: ${serverError})`, { cause }) : cause
}
