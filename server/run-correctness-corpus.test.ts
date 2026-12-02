import { expect, test } from 'bun:test'
import { streamFailure } from '../scripts/corpus-stream-error'

test('streamFailure carries the server error text', () => {
  const cause = new Error('aborted')
  const error = streamFailure('c1', 'model down', cause) as Error
  expect(error.message).toBe('c1: stream failed (server: model down)')
  expect(error.cause).toBe(cause)
})

test('streamFailure passes the original error through without server text', () => {
  const cause = new Error('x')
  expect(streamFailure('c1', null, cause)).toBe(cause)
})
