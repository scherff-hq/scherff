import { expect, test } from 'bun:test'
import { MEMORY_DEFAULTS } from '@scherff/protocol'
import { draftOf, settingsOf } from '../src/control/memory'

test('defaults round-trip through the draft', () => {
  expect(settingsOf(draftOf(MEMORY_DEFAULTS))).toEqual(MEMORY_DEFAULTS)
})

test('a zero or fractional threshold names the field', () => {
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), thresholdTokens: '0' })).toEqual({ field: 'thresholdTokens' })
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), subagentThresholdTokens: '1.5' })).toEqual({ field: 'subagentThresholdTokens' })
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), helloTimeoutMs: '' })).toEqual({ field: 'helloTimeoutMs' })
})

test('an own repository needs an address', () => {
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), source: 'git', url: '  ' })).toEqual({ field: 'url' })
})

test('an own repository address is trimmed and kept', () => {
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), source: 'git', url: ' git@example.test:me/memory.git ' })).toEqual({
    ...MEMORY_DEFAULTS,
    source: { kind: 'git', url: 'git@example.test:me/memory.git' },
  })
})

test('an unused address does not block the hub source', () => {
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), url: '' })).toEqual(MEMORY_DEFAULTS)
})
