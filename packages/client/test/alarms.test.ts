import { expect, test } from 'bun:test'
import { alarmSections, creatorText, en, finishedBadge, lastRun, lastRunText, limitsPatch, limitText, nextRunText, recurrenceText, tr } from '../src'
import type { AlarmEntry, AlarmLimits } from '../src/api/schemas'
import { ALARM_LIST_MAX, ALARM_RUNS_FOREVER } from '@scherff/sdk/browser'
import { ulid } from './support'

const NOW = Date.UTC(2026, 11, 14, 9, 0)

function cron(expression: string, timezone = 'UTC'): AlarmEntry['schedule'] {
  return { kind: 'cron', cron: expression, timezone }
}

function entry(extra: Partial<AlarmEntry> = {}): AlarmEntry {
  return {
    id: ulid(1),
    title: 'Report',
    status: 'active',
    target: 'session',
    createdBy: { kind: 'user', via: 'web' },
    schedule: cron('0 * * * *'),
    notifyOnFire: false,
    ...extra,
  }
}

const LIMITS: AlarmLimits = {
  lateAfterSeconds: 60,
  minIntervalMinutes: 5,
  maxActive: 100,
  maxActivePerSession: 10,
  pauseAfterFailures: 5,
  awaitTimeoutSeconds: 600,
  reconnectTimeoutSeconds: 120,
  runsDays: 60,
}

const clock = (locale: 'en' | 'tr', hour: number, minute: number): string =>
  new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1, hour, minute))

test('recurrence text for every sugar in en and tr', () => {
  expect(recurrenceText('en', cron('0 * * * *'), 'UTC')).toBe(en['alarms.every_hour'])
  expect(recurrenceText('en', cron('*/15 * * * *'), 'UTC')).toBe(en['alarms.every_minutes'].replace('{n}', '15'))
  expect(recurrenceText('en', cron('30 9 * * *'), 'UTC')).toBe(en['alarms.daily'].replace('{time}', clock('en', 9, 30)))
  expect(recurrenceText('en', cron('30 9 * * 1-5'), 'UTC')).toBe(en['alarms.weekdays'].replace('{time}', clock('en', 9, 30)))
  expect(recurrenceText('en', cron('5 18 * * 1'), 'UTC')).toBe(en['alarms.weekly'].replace('{day}', 'Monday').replace('{time}', clock('en', 18, 5)))
  expect(recurrenceText('tr', cron('5 18 * * 1'), 'UTC')).toBe(tr['alarms.weekly'].replace('{day}', 'Pazartesi').replace('{time}', '18:05'))
  expect(recurrenceText('en', cron('5 18 * * 7'), 'UTC')).toContain('Sunday')
  expect(recurrenceText('tr', cron('0 * * * *'), 'UTC')).toBe(tr['alarms.every_hour'])
})

test('cron times use the same clock as one-shot times in english', () => {
  expect(recurrenceText('en', cron('30 18 * * *'), 'UTC')).toContain('06:30 PM')
  expect(recurrenceText('en', { kind: 'once', runAt: Date.UTC(2026, 11, 16, 18, 30) }, 'UTC')).toContain('06:30 PM')
  expect(recurrenceText('tr', cron('30 18 * * *'), 'UTC')).toContain('18:30')
})

test('once shows only the time in the viewer zone', () => {
  const text = recurrenceText('en', { kind: 'once', runAt: Date.UTC(2026, 11, 16, 8, 0) }, 'UTC')
  expect(text).toBe(
    new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(Date.UTC(2026, 11, 16, 8, 0)),
  )
})

test('unknown cron shows the raw expression', () => {
  expect(recurrenceText('en', cron('0 9 1 * *'), 'UTC')).toBe('0 9 1 * *')
  expect(recurrenceText('en', cron('0,30 * * * *'), 'UTC')).toBe('0,30 * * * *')
})

test('zone suffix only when it differs', () => {
  expect(recurrenceText('en', cron('0 * * * *', 'Europe/Berlin'), 'UTC')).toBe(`${en['alarms.every_hour']} (Europe/Berlin)`)
  expect(recurrenceText('en', cron('0 * * * *', 'UTC'), 'UTC')).toBe(en['alarms.every_hour'])
})

test('sections split by status', () => {
  const sections = alarmSections([
    entry({ id: ulid(1), status: 'active' }),
    entry({ id: ulid(2), status: 'paused' }),
    entry({ id: ulid(3), status: 'done' }),
    entry({ id: ulid(4), status: 'cancelled' }),
    entry({ id: ulid(5), status: 'active' }),
  ])
  expect(sections.active.map((item) => item.id)).toEqual([ulid(1), ulid(5)])
  expect(sections.paused.map((item) => item.id)).toEqual([ulid(2)])
  expect(sections.finished.map((item) => item.id)).toEqual([ulid(3), ulid(4)])
})

test('archived alarms of any status sit only in the archive section', () => {
  const sections = alarmSections([
    entry({ id: ulid(1), status: 'active' }),
    entry({ id: ulid(2), status: 'active', archivedAt: 5 }),
    entry({ id: ulid(3), status: 'done', archivedAt: 5 }),
    entry({ id: ulid(4), status: 'paused', archivedAt: 5 }),
  ])
  expect(sections.active.map((item) => item.id)).toEqual([ulid(1)])
  expect(sections.paused).toEqual([])
  expect(sections.finished).toEqual([])
  expect(sections.archived.map((item) => item.id)).toEqual([ulid(2), ulid(3), ulid(4)])
})

test('creator text names the adapter or the session', () => {
  expect(creatorText('en', entry())).toBe(en['alarms.by_you'].replace('{via}', 'web'))
  expect(creatorText('en', entry({ createdBy: { kind: 'session', title: 'ocr-check' } }))).toBe(en['alarms.by_session'].replace('{title}', 'ocr-check'))
})

test('next run text is empty without a next run', () => {
  expect(nextRunText('en', entry(), NOW)).toBe('')
  expect(nextRunText('en', entry({ nextRunAt: NOW + 60_000 }), NOW)).not.toBe('')
})

test('last run text for failed shows the notice text, waiting shows queued', () => {
  const last = { scheduledFor: NOW, late: false, skipped: 0 }
  expect(lastRunText('en', entry(), NOW)).toBe('')
  expect(lastRunText('en', entry({ lastRun: { ...last, state: 'waiting' } }), NOW)).toContain(en['alarms.queued'])
  expect(lastRunText('en', entry({ lastRun: { ...last, state: 'delivered' } }), NOW)).toContain(en['alarms.state_delivered'])
  expect(lastRunText('en', entry({ lastRun: { ...last, state: 'interrupted' } }), NOW)).toContain(en['alarms.interrupted'])
  expect(lastRunText('en', entry({ lastRun: { ...last, state: 'missed' } }), NOW)).toContain(en['alarms.missed'])
  const failed = lastRunText('en', entry({ lastRun: { ...last, state: 'failed', errorCode: 'alarm_unknown' } }), NOW)
  expect(failed).toContain('There is no such alarm')
  const late = lastRunText('en', entry({ lastRun: { ...last, state: 'delivered', late: true, skipped: 2 } }), NOW)
  expect(late).toContain(en['alarms.late'])
  expect(late).toContain(en['alarms.skipped'].replace('{count}', '2'))
})

test('last run separates the time from the state and tones it', () => {
  const base = { scheduledFor: NOW, late: false, skipped: 0 }
  const run = (state: 'delivered' | 'failed' | 'missed' | 'interrupted') => lastRun('en', entry({ lastRun: { ...base, state } }), NOW)
  expect(lastRunText('en', entry({ lastRun: { ...base, state: 'missed' } }), NOW)).toContain(` · ${en['alarms.missed']}`)
  expect(run('delivered')?.tone).toBe('ok')
  expect(run('failed')?.tone).toBe('error')
  expect(run('missed')?.tone).toBe('warn')
  expect(run('interrupted')?.tone).toBe('warn')
  expect(run('delivered')?.tone).toBe('ok')
  expect(lastRun('en', entry({ lastRun: { ...base, state: 'delivered', late: true } }), NOW)?.tone).toBe('warn')
  expect(lastRun('en', entry({ lastRun: { ...base, state: 'delivered', skipped: 4 } }), NOW)?.tone).toBe('warn')
  expect(lastRun('en', entry({ lastRun: { ...base, state: 'failed', late: true } }), NOW)?.tone).toBe('error')
  expect(lastRun('en', entry(), NOW)).toBeUndefined()
})

test('finished alarms get a state badge', () => {
  const base = { scheduledFor: NOW, late: false, skipped: 0 }
  expect(finishedBadge('en', entry({ status: 'active' }))).toBeUndefined()
  expect(finishedBadge('en', entry({ status: 'cancelled' }))).toEqual({ label: en['alarms.status_cancelled'], tone: 'neutral' })
  expect(finishedBadge('en', entry({ status: 'done' }))).toEqual({ label: en['alarms.status_done'], tone: 'neutral' })
  expect(finishedBadge('en', entry({ status: 'done', lastRun: { ...base, state: 'delivered' } }))).toEqual({ label: en['alarms.state_delivered'], tone: 'ok' })
  expect(finishedBadge('tr', entry({ status: 'done', lastRun: { ...base, state: 'failed' } }))).toEqual({ label: tr['alarms.state_failed'], tone: 'error' })
  expect(finishedBadge('en', entry({ status: 'done', lastRun: { ...base, state: 'missed' } }))).toEqual({ label: en['alarms.state_missed'], tone: 'warn' })
})

test('a late or skipped delivered run gets a warn badge like its last-run line', () => {
  const base = { scheduledFor: NOW, late: false, skipped: 0 }
  expect(finishedBadge('en', entry({ status: 'done', lastRun: { ...base, state: 'delivered', late: true } }))?.tone).toBe('warn')
  expect(finishedBadge('en', entry({ status: 'done', lastRun: { ...base, state: 'delivered', skipped: 2 } }))?.tone).toBe('warn')
  expect(finishedBadge('en', entry({ status: 'done', lastRun: { ...base, state: 'failed', late: true } }))?.tone).toBe('error')
})

test('limitsPatch returns only the changed keys', () => {
  expect(limitsPatch(LIMITS, { maxActive: '50', minIntervalMinutes: '5' })).toEqual({ maxActive: 50 })
  expect(limitsPatch(LIMITS, {})).toEqual({})
})

test('limitsPatch refuses per-session above hub-wide and returns the field', () => {
  expect(limitsPatch(LIMITS, { maxActivePerSession: '101' })).toEqual({ field: 'maxActivePerSession' })
  expect(limitsPatch(LIMITS, { maxActive: '5' })).toEqual({ field: 'maxActivePerSession' })
})

test('limitsPatch refuses empty, zero, negative and fractional values with the field', () => {
  expect(limitsPatch(LIMITS, { lateAfterSeconds: '' })).toEqual({ field: 'lateAfterSeconds' })
  expect(limitsPatch(LIMITS, { lateAfterSeconds: 'abc' })).toEqual({ field: 'lateAfterSeconds' })
  expect(limitsPatch(LIMITS, { runsDays: '0' })).toEqual({ field: 'runsDays' })
  expect(limitsPatch(LIMITS, { pauseAfterFailures: '-1' })).toEqual({ field: 'pauseAfterFailures' })
  expect(limitsPatch(LIMITS, { awaitTimeoutSeconds: '1.5' })).toEqual({ field: 'awaitTimeoutSeconds' })
})

test('limitsPatch refuses a hub-wide maximum above the list limit', () => {
  expect(limitsPatch(LIMITS, { maxActive: String(ALARM_LIST_MAX + 1), maxActivePerSession: '10' })).toEqual({ field: 'maxActive' })
  expect(limitsPatch(LIMITS, { maxActive: String(ALARM_LIST_MAX) })).toEqual({ maxActive: ALARM_LIST_MAX })
})

test('an empty runsDays is shown for forever and sent as forever', () => {
  expect(limitText(null)).toBe('')
  expect(limitText(60)).toBe('60')
  expect(limitsPatch(LIMITS, { runsDays: '' })).toEqual({ runsDays: ALARM_RUNS_FOREVER })
  expect(limitsPatch({ ...LIMITS, runsDays: null }, { runsDays: '' })).toEqual({})
  expect(limitsPatch({ ...LIMITS, runsDays: null }, { runsDays: '30' })).toEqual({ runsDays: 30 })
  expect(limitsPatch(LIMITS, { lateAfterSeconds: '' })).toEqual({ field: 'lateAfterSeconds' })
})
