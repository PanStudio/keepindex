import { afterEach, describe, expect, it } from 'bun:test'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { testTmpRoot } from './test-tmp-root'

const originalTmpDir = process.env.KEEPINDEX_TEST_TMPDIR

afterEach(() => {
  if (originalTmpDir === undefined) {
    delete process.env.KEEPINDEX_TEST_TMPDIR
  } else {
    process.env.KEEPINDEX_TEST_TMPDIR = originalTmpDir
  }
})

describe('testTmpRoot', () => {
  it('uses and resolves KEEPINDEX_TEST_TMPDIR when set', () => {
    process.env.KEEPINDEX_TEST_TMPDIR = '  ./custom-tmp-dir  '
    expect(testTmpRoot()).toBe(resolve('./custom-tmp-dir'))
  })

  it('defaults to test-results/tmp/keepindex-tests when KEEPINDEX_TEST_TMPDIR is unset or blank', () => {
    const expected = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results', 'tmp', 'keepindex-tests')

    delete process.env.KEEPINDEX_TEST_TMPDIR
    expect(testTmpRoot()).toBe(expected)

    process.env.KEEPINDEX_TEST_TMPDIR = '   '
    expect(testTmpRoot()).toBe(expected)
  })
})
