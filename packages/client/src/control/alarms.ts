import { ALARM_LIMIT_KEYS, ALARM_LIST_MAX, ALARM_RUNS_FOREVER } from '@scherff/sdk/browser'
import type { Locale } from '@scherff/sdk/browser'
import type { AlarmEntry, AlarmLimits, AlarmLimitsPatch } from '../api/schemas'
import { notice } from '../format'
import { translate } from '../i18n/ui'
import type { WebKey } from '../i18n/keys'

export interface AlarmSections {
  active: AlarmEntry[]
  paused: AlarmEntry[]
  finished: AlarmEntry[]
  archived: AlarmEntry[]
}

const SUNDAY_UTC = Date.UTC(2024, 0, 7)
const DAY_MS = 86_400_000
const WEEK_DAYS = 7
const INTEGER = /^\d+$/
const STEP = /^\*\/(\d+)$/

export function alarmSections(alarms: AlarmEntry[]): AlarmSections {
  const shown = alarms.filter((alarm) => alarm.archivedAt === undefined)
  return {
    active: shown.filter((alarm) => alarm.status === 'active'),
    paused: shown.filter((alarm) => alarm.status === 'paused'),
    finished: shown.filter((alarm) => alarm.status === 'done' || alarm.status === 'cancelled'),
    archived: alarms.filter((alarm) => alarm.archivedAt !== undefined),
  }
}

function weekday(locale: Locale, day: number): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(SUNDAY_UTC + (day % WEEK_DAYS) * DAY_MS)
}

function clock(locale: Locale, hour: string, minute: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1, Number(hour), Number(minute)))
}

function dailyText(locale: Locale, minute: string, hour: string, dayOfWeek: string): string | undefined {
  if (!INTEGER.test(minute) || !INTEGER.test(hour)) return undefined
  const time = clock(locale, hour, minute)
  if (dayOfWeek === '*') return translate(locale, 'alarms.daily', { time })
  if (dayOfWeek === '1-5') return translate(locale, 'alarms.weekdays', { time })
  if (INTEGER.test(dayOfWeek) && Number(dayOfWeek) <= WEEK_DAYS) return translate(locale, 'alarms.weekly', { day: weekday(locale, Number(dayOfWeek)), time })
  return undefined
}

function cronText(locale: Locale, expression: string): string {
  const [minute, hour, dayOfMonth, month, dayOfWeek, ...extra] = expression.split(' ')
  if (minute === undefined || hour === undefined || dayOfWeek === undefined || extra.length > 0) return expression
  if (dayOfMonth !== '*' || month !== '*') return expression
  if (minute === '0' && hour === '*' && dayOfWeek === '*') return translate(locale, 'alarms.every_hour')
  const step = STEP.exec(minute)?.[1]
  if (step !== undefined && hour === '*' && dayOfWeek === '*') return translate(locale, 'alarms.every_minutes', { n: step })
  return dailyText(locale, minute, hour, dayOfWeek) ?? expression
}

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString()
}

export function stamp(locale: Locale, ms: number, zone: string | undefined, now?: number): string {
  const clock: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  const options: Intl.DateTimeFormatOptions = now !== undefined && sameDay(ms, now) ? clock : { day: 'numeric', month: 'short', ...clock }
  return new Intl.DateTimeFormat(locale, zone === undefined ? options : { ...options, timeZone: zone }).format(ms)
}

export function recurrenceText(locale: Locale, schedule: AlarmEntry['schedule'], viewerZone: string): string {
  const text = schedule.kind === 'once' ? stamp(locale, schedule.runAt, viewerZone) : cronText(locale, schedule.cron)
  if (schedule.timezone === undefined || schedule.timezone === viewerZone) return text
  return `${text} (${schedule.timezone})`
}

export function nextRunText(locale: Locale, entry: AlarmEntry, now: number): string {
  if (entry.nextRunAt === undefined) return ''
  return stamp(locale, entry.nextRunAt, undefined, now)
}

export function creatorText(locale: Locale, entry: AlarmEntry): string {
  if (entry.createdBy.kind === 'user') return translate(locale, 'alarms.by_you', { via: entry.createdBy.via })
  return translate(locale, 'alarms.by_session', { title: entry.createdBy.title })
}

const RUN_STATE_KEYS = {
  pending: 'alarms.state_pending',
  waiting: 'alarms.queued',
  delivering: 'alarms.state_delivering',
  delivered: 'alarms.state_delivered',
  failed: 'alarms.state_failed',
  interrupted: 'alarms.interrupted',
  superseded: 'alarms.state_superseded',
  missed: 'alarms.missed',
} as const satisfies Record<NonNullable<AlarmEntry['lastRun']>['state'], WebKey>

const BADGE_KEYS = {
  pending: 'alarms.state_pending',
  waiting: 'alarms.state_waiting',
  delivering: 'alarms.state_delivering',
  delivered: 'alarms.state_delivered',
  failed: 'alarms.state_failed',
  interrupted: 'alarms.state_interrupted',
  superseded: 'alarms.state_superseded',
  missed: 'alarms.state_missed',
} as const satisfies Record<NonNullable<AlarmEntry['lastRun']>['state'], WebKey>

export type RunTone = 'ok' | 'warn' | 'error' | 'neutral'

const RUN_TONES: Record<NonNullable<AlarmEntry['lastRun']>['state'], RunTone> = {
  pending: 'neutral',
  waiting: 'neutral',
  delivering: 'neutral',
  delivered: 'ok',
  failed: 'error',
  interrupted: 'warn',
  superseded: 'neutral',
  missed: 'warn',
}

export interface LastRun {
  time: string
  state: string
  tone: RunTone
}

export function lastRun(locale: Locale, entry: AlarmEntry, now: number): LastRun | undefined {
  const run = entry.lastRun
  if (run === undefined) return undefined
  const state =
    run.state === 'failed' && run.errorCode !== undefined ? notice(locale, run.errorCode, run.errorParams) : translate(locale, RUN_STATE_KEYS[run.state])
  const parts: string[] = [state]
  const tone = RUN_TONES[run.state]
  if (run.late) parts.push(translate(locale, 'alarms.late'))
  if (run.skipped > 0) parts.push(translate(locale, 'alarms.skipped', { count: run.skipped }))
  return {
    time: stamp(locale, run.scheduledFor, undefined, now),
    state: parts.join(', '),
    tone: tone === 'ok' && (run.late || run.skipped > 0) ? 'warn' : tone,
  }
}

export function lastRunText(locale: Locale, entry: AlarmEntry, now: number): string {
  const run = lastRun(locale, entry, now)
  return run === undefined ? '' : `${run.time} · ${run.state}`
}

export interface Badge {
  label: string
  tone: RunTone
}

export function finishedBadge(locale: Locale, entry: AlarmEntry): Badge | undefined {
  if (entry.status === 'cancelled') return { label: translate(locale, 'alarms.status_cancelled'), tone: 'neutral' }
  if (entry.status !== 'done') return undefined
  const run = entry.lastRun
  if (run === undefined) return { label: translate(locale, 'alarms.status_done'), tone: 'neutral' }
  const tone = RUN_TONES[run.state]
  return { label: translate(locale, BADGE_KEYS[run.state]), tone: tone === 'ok' && (run.late || run.skipped > 0) ? 'warn' : tone }
}

type LimitKey = (typeof ALARM_LIMIT_KEYS)[number]

function invalidField(limits: AlarmLimits): LimitKey | undefined {
  return ALARM_LIMIT_KEYS.find((key) => {
    const value = limits[key]
    if (value === null) return key !== 'runsDays'
    return (
      !Number.isInteger(value) || value <= 0 || (key === 'maxActive' && value > ALARM_LIST_MAX) || (key === 'maxActivePerSession' && value > limits.maxActive)
    )
  })
}

export function limitText(value: number | null): string {
  return value === null ? '' : String(value)
}

export function limitsPatch(current: AlarmLimits, edited: Record<string, string>): AlarmLimitsPatch | { field: string } {
  const patch: AlarmLimitsPatch = {}
  for (const key of ALARM_LIMIT_KEYS) {
    const raw = edited[key]
    if (raw === undefined) continue
    const text = raw.trim()
    if (key === 'runsDays' && text === '') {
      if (current.runsDays !== null) patch.runsDays = ALARM_RUNS_FOREVER
      continue
    }
    const value = Number(text)
    if (text === '' || Number.isNaN(value)) return { field: key }
    if (value !== current[key]) patch[key] = value
  }
  const merged = { ...current, ...patch, runsDays: patch.runsDays === ALARM_RUNS_FOREVER ? null : (patch.runsDays ?? current.runsDays) }
  const field = invalidField(merged as AlarmLimits)
  return field === undefined ? patch : { field }
}
