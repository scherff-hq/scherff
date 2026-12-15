import { describe, expect, test } from 'bun:test'
import { catchUp, displayZone, firstRun, localText, nextAfter, parseDuration, resolveWhen, sugarToCron } from '../../src/alarms/schedule'
import type { AlarmSchedule, ScheduleContext } from '../../src/alarms/schedule'

const HOUR = 3_600_000
const NEW_YORK = 'America/New_York'

function ctx(over: Partial<ScheduleContext> = {}): ScheduleContext {
  return { now: Date.UTC(2026, 11, 14, 12, 0, 0), hubTimezone: 'Europe/Istanbul', minIntervalMinutes: 5, ...over }
}

function cron(schedule: ReturnType<typeof resolveWhen>): Extract<AlarmSchedule, { kind: 'cron' }> {
  if ('ok' in schedule || schedule.kind !== 'cron') throw new Error('expected a cron schedule')
  return schedule
}

describe('sugarToCron', () => {
  test.each([
    ['every hour', '0 * * * *'],
    ['every 15m', '*/15 * * * *'],
    ['daily 09:00', '0 9 * * *'],
    ['weekdays 09:30', '30 9 * * 1-5'],
    ['weekly mon 08:00', '0 8 * * 1'],
  ])('%s compiles to %s', (phrase, expected) => {
    expect(sugarToCron(phrase)).toBe(expected)
  })

  test('every 7m is refused because 60 is not divisible', () => {
    expect(sugarToCron('every 7m')).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })

  test('an unknown phrase is refused', () => {
    expect(sugarToCron('daily 9')).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })
})

describe('parseDuration', () => {
  test('minutes hours and days', () => {
    expect(parseDuration('30m')).toBe(1_800_000)
    expect(parseDuration('2h')).toBe(2 * HOUR)
    expect(parseDuration('1d')).toBe(86_400_000)
  })

  test('rubbish is undefined', () => {
    expect(parseDuration('soon')).toBeUndefined()
    expect(parseDuration('0m')).toBeUndefined()
  })
})

describe('resolveWhen once', () => {
  test('in 30m is now plus the duration', () => {
    const c = ctx()
    expect(resolveWhen({ in: '30m' }, c)).toEqual({ kind: 'once', runAt: c.now + 1_800_000 })
  })

  test('a non positive or unparseable in is refused', () => {
    expect(resolveWhen({ in: '0m' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
    expect(resolveWhen({ in: 'later' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })

  test('at without offset uses the hub zone', () => {
    expect(resolveWhen({ at: '2026-12-15 09:00' }, ctx())).toEqual({
      kind: 'once',
      runAt: Date.UTC(2026, 11, 15, 6, 0),
      timezone: 'Europe/Istanbul',
    })
  })

  test('at without offset and without any zone is refused', () => {
    expect(resolveWhen({ at: '2026-12-15 09:00' }, ctx({ hubTimezone: undefined }))).toEqual({ ok: false, code: 'alarm_timezone_required' })
  })

  test('an explicit zone wins over the hub zone', () => {
    expect(resolveWhen({ at: '2026-12-15 09:00', timezone: 'Europe/Berlin' }, ctx())).toEqual({
      kind: 'once',
      runAt: Date.UTC(2026, 11, 15, 8, 0),
      timezone: 'Europe/Berlin',
    })
  })

  test('at with an offset needs no zone', () => {
    expect(resolveWhen({ at: '2026-12-15T09:00+01:00' }, ctx({ hubTimezone: undefined }))).toEqual({
      kind: 'once',
      runAt: Date.UTC(2026, 11, 15, 8, 0),
    })
    expect(resolveWhen({ at: '2026-12-15T09:00Z' }, ctx({ hubTimezone: undefined }))).toEqual({
      kind: 'once',
      runAt: Date.UTC(2026, 11, 15, 9, 0),
    })
  })

  test('at in the past refuses alarm_in_past', () => {
    expect(resolveWhen({ at: '2026-12-14 12:00' }, ctx({ hubTimezone: 'UTC' }))).toEqual({ ok: false, code: 'alarm_in_past' })
    expect(resolveWhen({ at: '2026-12-01T09:00Z' }, ctx())).toEqual({ ok: false, code: 'alarm_in_past' })
  })

  test('an unparseable at is refused', () => {
    expect(resolveWhen({ at: 'tomorrow' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
    expect(resolveWhen({ at: '2026-13-40 09:00' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })

  test('America/New_York 2026-03-08 02:30 refuses alarm_nonexistent_time', () => {
    const c = ctx({ now: Date.UTC(2026, 2, 1) })
    expect(resolveWhen({ at: '2026-03-08 02:30', timezone: NEW_YORK }, c)).toEqual({ ok: false, code: 'alarm_nonexistent_time' })
  })

  test('2026-11-01 01:30 New_York takes the first (EDT) instant', () => {
    const c = ctx({ now: Date.UTC(2026, 10, 1) })
    expect(resolveWhen({ at: '2026-11-01 01:30', timezone: NEW_YORK }, c)).toEqual({
      kind: 'once',
      runAt: Date.UTC(2026, 10, 1, 5, 30),
      timezone: NEW_YORK,
    })
  })

  test('firstRun of a once schedule is its time', () => {
    expect(firstRun({ kind: 'once', runAt: 42 }, 1)).toBe(42)
  })
})

describe('resolveWhen cron', () => {
  test('a valid cron keeps its string and zone', () => {
    const s = cron(resolveWhen({ cron: '0 9 * * *' }, ctx()))
    expect(s).toEqual({ kind: 'cron', cron: '0 9 * * *', timezone: 'Europe/Istanbul' })
  })

  test('a cron without any zone is refused', () => {
    expect(resolveWhen({ cron: '0 9 * * *' }, ctx({ hubTimezone: undefined }))).toEqual({ ok: false, code: 'alarm_timezone_required' })
  })

  test('cron with six fields refused', () => {
    expect(resolveWhen({ cron: '0 0 9 * * *' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })

  test('an unparseable cron is refused', () => {
    expect(resolveWhen({ cron: '99 9 * * *' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })

  test('a cron with no future occurrence is refused', () => {
    expect(resolveWhen({ cron: '0 0 30 2 *' }, ctx())).toEqual({ ok: false, code: 'alarm_bad_schedule' })
  })

  test('*/2 * * * * refused alarm_too_frequent with minutes 5', () => {
    expect(resolveWhen({ cron: '*/2 * * * *' }, ctx())).toEqual({ ok: false, code: 'alarm_too_frequent', params: { minutes: 5 } })
  })

  test('0,1 9 * * * refused even when now is 09:00:30', () => {
    const c = ctx({ hubTimezone: 'UTC', now: Date.UTC(2026, 11, 14, 9, 0, 30) })
    expect(resolveWhen({ cron: '0,1 9 * * *' }, c)).toEqual({ ok: false, code: 'alarm_too_frequent', params: { minutes: 5 } })
  })

  test('firstRun of a cron schedule is the next occurrence', () => {
    const s = cron(resolveWhen({ cron: '0 * * * *' }, ctx({ hubTimezone: 'UTC' })))
    expect(firstRun(s, Date.UTC(2026, 11, 14, 12, 30))).toBe(Date.UTC(2026, 11, 14, 13, 0))
  })
})

describe('nextAfter', () => {
  test('is strictly after an exact occurrence', () => {
    const at = Date.UTC(2026, 11, 14, 13, 0)
    expect(nextAfter('0 * * * *', 'UTC', at)).toBe(at + HOUR)
    expect(nextAfter('0 * * * *', 'UTC', at - 1)).toBe(at)
  })

  test('daily 02:30 in New_York on 2026-03-08 fires at 03:00 EDT', () => {
    const after = Date.UTC(2026, 2, 7, 12, 0)
    expect(nextAfter('30 2 * * *', NEW_YORK, after)).toBe(Date.UTC(2026, 2, 8, 7, 0))
  })

  test('the gap day still fires once at the first valid time after the gap', () => {
    const first = nextAfter('0 3 * * *', NEW_YORK, Date.UTC(2026, 2, 7, 12, 0))
    expect(first).toBe(Date.UTC(2026, 2, 8, 7, 0))
    expect(localText(Date.UTC(2026, 2, 8, 7, 0), NEW_YORK)).toBe('2026-03-08 03:00')
  })

  test('daily 01:30 in New_York on 2026-11-01 fires once', () => {
    const after = Date.UTC(2026, 10, 1, 0, 0)
    const first = nextAfter('30 1 * * *', NEW_YORK, after)
    expect(first).toBe(Date.UTC(2026, 10, 1, 5, 30))
    expect(nextAfter('30 1 * * *', NEW_YORK, Date.UTC(2026, 10, 1, 5, 30))).toBe(Date.UTC(2026, 10, 2, 6, 30))
  })
})

describe('catchUp', () => {
  test('over 24 missed hourly runs gives skipped 23, the last hour at or before now, and the following hour next', () => {
    const s: Extract<AlarmSchedule, { kind: 'cron' }> = { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' }
    const due = Date.UTC(2026, 11, 13, 12, 0)
    const now = Date.UTC(2026, 11, 14, 11, 30)
    expect(catchUp(s, due, now)).toEqual({
      scheduledFor: Date.UTC(2026, 11, 14, 11, 0),
      skipped: 23,
      next: Date.UTC(2026, 11, 14, 12, 0),
    })
  })

  test('a single due run skips nothing', () => {
    const s: Extract<AlarmSchedule, { kind: 'cron' }> = { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' }
    const due = Date.UTC(2026, 11, 14, 11, 0)
    expect(catchUp(s, due, due + 10_000)).toEqual({ scheduledFor: due, skipped: 0, next: due + HOUR })
  })
})

describe('text helpers', () => {
  test('localText prints the wall time in the zone', () => {
    expect(localText(Date.UTC(2026, 11, 15, 6, 0), 'Europe/Istanbul')).toBe('2026-12-15 09:00')
  })

  test('displayZone prefers the schedule, then the hub, and has none otherwise', () => {
    expect(displayZone({ kind: 'cron', cron: '0 * * * *', timezone: 'Europe/Berlin' }, 'Europe/Istanbul')).toBe('Europe/Berlin')
    expect(displayZone({ kind: 'once', runAt: 1 }, 'Europe/Istanbul')).toBe('Europe/Istanbul')
    expect(displayZone({ kind: 'once', runAt: 1 }, undefined)).toBeUndefined()
  })
})
