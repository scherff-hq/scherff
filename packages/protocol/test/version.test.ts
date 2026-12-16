import { test, expect } from 'bun:test'
import { checkProtocol, PROTOCOL_VERSION } from '../src/index'

test('same version is compatible', () => {
  expect(checkProtocol(PROTOCOL_VERSION)).toEqual({ ok: true })
})
test('lower remote is older', () => {
  expect(checkProtocol(PROTOCOL_VERSION - 1)).toEqual({ ok: false, reason: 'older' })
})
test('higher remote is newer', () => {
  expect(checkProtocol(PROTOCOL_VERSION + 1)).toEqual({ ok: false, reason: 'newer' })
})

test('protocol version is 4', () => {
  expect(PROTOCOL_VERSION).toBe(4)
})
