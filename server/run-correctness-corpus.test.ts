import { describe, expect, it, test } from 'bun:test'
import { recordFetchFailure } from '../scripts/corpus-record-error'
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

describe('recordFetchFailure', () => {
  it('includes server error text when present', () => {
    expect(recordFetchFailure('c1', 500, 'boom')).toBe('c1: query record HTTP 500 (server: boom)')
  })
  it('omits the server suffix when there is no error text', () => {
    expect(recordFetchFailure('c1', 404, null)).toBe('c1: query record HTTP 404')
  })
})
