import { expect, test } from 'bun:test'
import { dayKey, groupFlags, growStart, openStart, WINDOW } from '../../src/chat/groups'
import { message, ulid } from '../support'

const conv = ulid(1)
const HOUR = 3_600_000

test('a window opens on the last twenty messages only when more than thirty exist', () => {
  expect(WINDOW).toBe(20)
  expect(openStart(30)).toBe(0)
  expect(openStart(31)).toBe(11)
  expect(openStart(60)).toBe(40)
})

test('the window grows by twenty and stops at zero', () => {
  expect(growStart(40)).toBe(20)
  expect(growStart(5)).toBe(0)
})

test('messages group by author within a day and a five minute gap', () => {
  const day = new Date(2026, 11, 1, 10).getTime()
  const list = [
    message(1, conv, { createdAt: day }),
    message(2, conv, { createdAt: day + 60_000 }),
    message(3, conv, { createdAt: day + 120_000, author: { kind: 'user' } }),
    message(4, conv, { createdAt: day + 120_000 + 10 * 60_000, author: { kind: 'user' } }),
    message(5, conv, { createdAt: day + 2 * HOUR * 12, author: { kind: 'user' } }),
  ]
  expect(list.map((_, at) => groupFlags(list, at))).toEqual([
    { first: true, last: false },
    { first: false, last: true },
    { first: true, last: true },
    { first: true, last: true },
    { first: true, last: true },
  ])
})

test('plugins group per plugin name', () => {
  const list = [message(1, conv, { author: { kind: 'plugin', plugin: 'a' } }), message(2, conv, { author: { kind: 'plugin', plugin: 'b' } })]
  expect(groupFlags(list, 0).last).toBe(true)
  expect(groupFlags(list, 1).first).toBe(true)
})

test('dayKey separates calendar days in local time', () => {
  expect(dayKey(new Date(2026, 11, 1, 23, 59).getTime())).not.toBe(dayKey(new Date(2026, 11, 2, 0, 1).getTime()))
  expect(dayKey(new Date(2026, 11, 1, 1).getTime())).toBe(dayKey(new Date(2026, 11, 1, 22).getTime()))
})
