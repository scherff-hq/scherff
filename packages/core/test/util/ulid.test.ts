import { describe, expect, test } from 'bun:test'
import { ULID_PATTERN } from '@scherff/sdk'
import type * as UlidModule from '../../src/util/ulid'

const specifier = '../../src/util/ulid?isolated'
const { newUlid } = (await import(specifier)) as typeof UlidModule

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const timeOf = (id: string) =>
  id
    .slice(0, 10)
    .split('')
    .reduce((n, c) => n * 32 + CROCKFORD.indexOf(c), 0)

describe('newUlid', () => {
  test('matches the sdk pattern and encodes the time', () => {
    const now = 1_765_000_000_000
    const id = newUlid(now)
    expect(ULID_PATTERN.test(id)).toBe(true)
    expect(timeOf(id)).toBe(now)
  })

  test('1000 ids made in one millisecond sort in creation order', () => {
    const now = 1_765_000_000_123
    const ids = Array.from({ length: 1000 }, () => newUlid(now))
    expect([...ids].sort()).toEqual(ids)
    expect(new Set(ids).size).toBe(1000)
  })

  test('later milliseconds sort after earlier ones', () => {
    const a = newUlid(1_765_000_001_000)
    const b = newUlid(1_765_000_001_001)
    expect(a < b).toBe(true)
  })

  test('a clock that steps back never produces a smaller id', () => {
    const a = newUlid(1_765_000_002_000)
    const b = newUlid(1_765_000_001_000)
    expect(a < b).toBe(true)
  })
})
