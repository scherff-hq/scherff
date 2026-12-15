import { describe, expect, test } from 'bun:test'
import { alarmEntrySchema, alarmLimitsPatchSchema, alarmLimitsSchema, t } from '../src/index'

const limits = {
  lateAfterSeconds: 300,
  minIntervalMinutes: 5,
  maxActive: 20,
  maxActivePerSession: 5,
  pauseAfterFailures: 3,
  awaitTimeoutSeconds: 600,
  reconnectTimeoutSeconds: 120,
  runsDays: 30,
}

describe('alarm limits', () => {
  test('limits with maxActivePerSession above maxActive fail', () => {
    expect(alarmLimitsSchema.safeParse({ ...limits, maxActivePerSession: 21 }).success).toBe(false)
    expect(alarmLimitsSchema.safeParse(limits).success).toBe(true)
  })

  test('runsDays null is accepted', () => {
    expect(alarmLimitsSchema.safeParse({ ...limits, runsDays: null }).success).toBe(true)
    expect(alarmLimitsSchema.safeParse({ ...limits, lateAfterSeconds: null }).success).toBe(false)
  })

  test('patch accepts forever for runsDays only', () => {
    expect(alarmLimitsPatchSchema.safeParse({ runsDays: 'forever' }).success).toBe(true)
    expect(alarmLimitsPatchSchema.safeParse({ maxActive: 'forever' }).success).toBe(false)
  })

  test('patch rejects unknown keys and accepts null values', () => {
    expect(alarmLimitsPatchSchema.safeParse({ runsDays: null, maxActive: 4 }).success).toBe(true)
    expect(alarmLimitsPatchSchema.safeParse({ other: 1 }).success).toBe(false)
  })
})

describe('alarm entry', () => {
  test('entry parses a cron alarm with a failed last run', () => {
    const entry = {
      id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      title: 'Build',
      status: 'active',
      target: 'session',
      machineId: 'laptop',
      createdBy: { kind: 'user', via: 'chat' },
      schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'Europe/Istanbul' },
      nextRunAt: 1000,
      notifyOnFire: true,
      lastRun: { state: 'failed', scheduledFor: 900, late: false, skipped: 0, errorCode: 'alarm_target_gone', errorParams: { machine: 'Laptop' } },
    }
    expect(alarmEntrySchema.parse(entry)).toEqual(entry as never)
  })
})

describe('alarm delivery uncertainty wording', () => {
  const params = { title: 'raise the price' }

  test('the header for an unconfirmed delivery does not claim it could not be delivered', () => {
    expect(t('en', 'alarm_unsure', params)).toContain('raise the price')
    expect(t('en', 'alarm_unsure', params)).not.toContain('could not be delivered')
    expect(t('tr', 'alarm_unsure', params)).toContain('raise the price')
    expect(t('tr', 'alarm_unsure', params)).not.toContain('iletilemedi')
  })

  test('an interrupted alarm says it is not known whether it reached the session, in both languages', () => {
    expect(t('en', 'alarm_interrupted', params)).toContain('not known whether it reached the session')
    expect(t('en', 'alarm_delivery_unknown')).toContain('not known whether the alarm reached the session')
    expect(t('tr', 'alarm_interrupted', params)).toContain('bilinmiyor')
    expect(t('tr', 'alarm_delivery_unknown')).toContain('bilinmiyor')
  })
})
