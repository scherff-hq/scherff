import { describe, expect, test } from 'bun:test'
import { MEMORY_DEFAULTS } from '@scherff/protocol'
import { effectiveRollover } from '../src/index'

const local = { thresholdTokens: 150_000, helloTimeoutMs: 60_000 }

describe('effective rollover', () => {
  test('unset hub settings keep the agent json rollover', () => {
    expect(effectiveRollover(null, local)).toEqual(local)
    expect(effectiveRollover(null, undefined)).toBeUndefined()
  })

  test('hub settings win as a whole block', () => {
    expect(effectiveRollover(MEMORY_DEFAULTS, local)).toEqual({ thresholdTokens: 200_000, subagentThresholdTokens: 300_000, helloTimeoutMs: 90_000 })
    expect(effectiveRollover(MEMORY_DEFAULTS, undefined)).toEqual({ thresholdTokens: 200_000, subagentThresholdTokens: 300_000, helloTimeoutMs: 90_000 })
  })

  test('handoff off in the hub turns it off even when agent json has it', () => {
    const off = { ...MEMORY_DEFAULTS, rollover: { ...MEMORY_DEFAULTS.rollover, on: false } }
    expect(effectiveRollover(off, local)).toBeUndefined()
  })
})
