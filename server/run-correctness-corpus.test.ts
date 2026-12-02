import { describe, expect, it } from 'bun:test'
import { recordFetchFailure } from '../scripts/corpus-record-error'

describe('recordFetchFailure', () => {
  it('includes server error text when present', () => {
    expect(recordFetchFailure('c1', 500, 'boom')).toBe('c1: query record HTTP 500 (server: boom)')
  })
  it('omits the server suffix when there is no error text', () => {
    expect(recordFetchFailure('c1', 404, null)).toBe('c1: query record HTTP 404')
  })
})
