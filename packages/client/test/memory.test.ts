import { expect, test } from 'bun:test'
import { MEMORY_DEFAULTS } from '@scherff/protocol'
import { draftOf, settingsOf } from '../src/control/memory'

test('defaults round-trip through the draft', () => {
  expect(settingsOf(draftOf(MEMORY_DEFAULTS))).toEqual(MEMORY_DEFAULTS)
})

test('a zero or fractional threshold names the field', () => {
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), thresholdTokens: '0' })).toEqual({ field: 'thresholdTokens' })
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), subagentThresholdTokens: '1.5' })).toEqual({ field: 'subagentThresholdTokens' })
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), helloSeconds: '' })).toEqual({ field: 'helloSeconds' })
  expect(settingsOf({ ...draftOf(MEMORY_DEFAULTS), helloSeconds: '0' })).toEqual({ field: 'helloSeconds' })
})

test('the wait is edited in seconds and a value saved with milliseconds survives', () => {
  const saved = { ...MEMORY_DEFAULTS, rollover: { ...MEMORY_DEFAULTS.rollover, helloTimeoutMs: 1500 } }
  expect(draftOf(saved).helloSeconds).toBe('1.5')
  expect(settingsOf(draftOf(saved))).toEqual(saved)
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
