import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

it('copies nothing into the runtime image straight from the checkout', () => {
  const dockerfile = readFileSync(join(import.meta.dir, '..', 'Dockerfile'), 'utf8')
  const runtime = dockerfile.slice(dockerfile.indexOf(' AS runtime'))
  const direct = runtime.split('\n').filter((line) => /^\s*(?:COPY|ADD)\b/i.test(line) && !line.includes('--from='))
  // Files from the checkout keep its modes. The build stage makes them readable.
  expect(direct).toEqual([])
})
