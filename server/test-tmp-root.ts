import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// KeepIndex only indexes below /home or /mnt, so test fixtures must live there too.
// KEEPINDEX_TEST_TMPDIR wins; otherwise a gitignored directory inside the checkout,
// which sits under the same allowed roots and is writable wherever the checkout is.
export function testTmpRoot(): string {
  const explicit = process.env.KEEPINDEX_TEST_TMPDIR?.trim()
  return explicit ? resolve(explicit) : join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results', 'tmp', 'keepindex-tests')
}
