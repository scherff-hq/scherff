import { describe, expect, test } from 'bun:test'
import { quotaConfigSchema, nextReset, quotaLevel } from '../../src/index'

const NOW = Date.parse('2026-12-07T10:00:00Z')
const defaults = quotaConfigSchema.parse({})

describe('quota level', () => {
  test('uses the default thresholds', () => {
    expect(quotaLevel([{ fiveHour: { utilization: 79.4 } }], defaults, NOW)).toEqual({ level: 'ok', max: 79 })
    expect(quotaLevel([{ fiveHour: { utilization: 80 } }], defaults, NOW)).toEqual({ level: 'warn', max: 80 })
    expect(quotaLevel([{ sevenDay: { utilization: 94 } }], defaults, NOW).level).toBe('warn')
    expect(quotaLevel([{ sevenDay: { utilization: 95 } }], defaults, NOW).level).toBe('critical')
  })

  test('honours configured thresholds', () => {
    const config = quotaConfigSchema.parse({ warnPercent: 50, criticalPercent: 70 })
    expect(quotaLevel([{ fiveHour: { utilization: 60 } }], config, NOW).level).toBe('warn')
  })

  test('takes the highest window of every account and ignores one whose reset has passed', () => {
    const usages = [{ fiveHour: { utilization: 99, resetsAt: '2026-12-07T09:00:00Z' }, sevenDay: { utilization: 30 } }, { fiveHour: { utilization: 41 } }]
    expect(quotaLevel(usages, defaults, NOW)).toEqual({ level: 'ok', max: 41 })
  })

  test('model-scoped limits never raise the level; group limits do', () => {
    const fable = { id: 'f', label: 'Fable', window: 'weekly' as const, utilization: 100, resetsAt: '2026-12-08T10:00:00Z', scoped: true as const }
    const config = quotaConfigSchema.parse({})
    expect(quotaLevel([{ sevenDay: { utilization: 10, resetsAt: '2026-12-08T10:00:00Z' }, limits: [fable] }], config, NOW)).toEqual({ level: 'ok', max: 10 })
    const group = { id: 'gemini-weekly', label: 'Gemini Models', window: 'weekly' as const, utilization: 99.5, resetsAt: '2026-12-08T10:00:00Z' }
    expect(quotaLevel([{ limits: [group] }], config, NOW).level).toBe('critical')
  })

  test('no usage at all is ok with zero', () => {
    expect(quotaLevel([], defaults, NOW)).toEqual({ level: 'ok', max: 0 })
    expect(quotaLevel([{}], defaults, NOW)).toEqual({ level: 'ok', max: 0 })
  })
})

describe('next reset', () => {
  test('is the earliest reset still in the future', () => {
    const usages = [
      { fiveHour: { utilization: 97, resetsAt: '2026-12-07T12:00:00Z' }, sevenDay: { utilization: 5, resetsAt: '2026-12-07T10:30:00Z' } },
      { fiveHour: { utilization: 1, resetsAt: '2026-12-07T09:00:00Z' } },
    ]
    expect(nextReset(usages, NOW)).toBe(Date.parse('2026-12-07T10:30:00Z'))
  })

  test('is undefined without a future reset', () => {
    expect(nextReset([{ fiveHour: { utilization: 1 } }], NOW)).toBeUndefined()
    expect(nextReset([{ fiveHour: { utilization: 1, resetsAt: 'not a date' } }], NOW)).toBeUndefined()
  })
})
