import type { AlarmWhen } from '@scherff/protocol'
import { Cron } from 'croner'
import { isTimeZone } from '../config/hub-config'
import { refuse } from '../input/common'
import type { Refusal } from '../input/common'

export type AlarmSchedule = { kind: 'once'; runAt: number; timezone?: string } | { kind: 'cron'; cron: string; timezone: string }

export interface ScheduleContext {
  now: number
  hubTimezone: string | undefined
  minIntervalMinutes: number
}

type CronSchedule = Extract<AlarmSchedule, { kind: 'cron' }>

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const GAP_HORIZON_MS = 8 * DAY_MS
const MINUTES_PER_HOUR = 60
const CRON_FIELDS = 5

const DURATION_UNITS: Record<string, number> = { m: MINUTE_MS, h: HOUR_MS, d: DAY_MS }
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?$/
const CLOCK = /^(\d{2}):(\d{2})$/

function badSchedule(): Refusal {
  return refuse('alarm_bad_schedule')
}

function group(m: RegExpExecArray, index: number): string {
  const value = m[index]
  if (value === undefined) throw new Error(`regular expression group ${String(index)} did not match`)
  return value
}

export function parseDuration(text: string): number | undefined {
  const m = /^(\d+)([mhd])$/.exec(text.trim())
  if (m === null) return undefined
  const unit = DURATION_UNITS[group(m, 2)]
  if (unit === undefined) throw new Error(`unknown duration unit ${group(m, 2)}`)
  const ms = Number(group(m, 1)) * unit
  return ms > 0 ? ms : undefined
}

function clock(text: string): { hour: number; minute: number } | undefined {
  const m = CLOCK.exec(text)
  if (m === null) return undefined
  const hour = Number(group(m, 1))
  const minute = Number(group(m, 2))
  return hour < 24 && minute < MINUTES_PER_HOUR ? { hour, minute } : undefined
}

function everyMinutes(text: string): string | Refusal {
  const m = /^(\d+)m$/.exec(text)
  if (m === null) return badSchedule()
  const n = Number(group(m, 1))
  return n > 0 && n < MINUTES_PER_HOUR && MINUTES_PER_HOUR % n === 0 ? `*/${String(n)} * * * *` : badSchedule()
}

function atClock(time: string, dayOfWeek: string): string | Refusal {
  const t = clock(time)
  return t === undefined ? badSchedule() : `${String(t.minute)} ${String(t.hour)} * * ${dayOfWeek}`
}

export function sugarToCron(phrase: string): string | Refusal {
  const [head, a, b, ...rest] = phrase.trim().toLowerCase().split(/\s+/)
  if (a === undefined || rest.length > 0) return badSchedule()
  if (b === undefined) {
    if (head === 'every') return a === 'hour' ? '0 * * * *' : everyMinutes(a)
    if (head === 'daily') return atClock(a, '*')
    if (head === 'weekdays') return atClock(a, '1-5')
    return badSchedule()
  }
  const day = WEEKDAYS.indexOf(a)
  return head === 'weekly' && day >= 0 ? atClock(b, String(day)) : badSchedule()
}

function formatter(timezone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

interface WallParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function wallParts(ms: number, timezone: string): WallParts {
  const found = new Map<string, number>()
  for (const p of formatter(timezone).formatToParts(new Date(ms))) found.set(p.type, Number(p.value))
  const need = (type: string): number => {
    const value = found.get(type)
    if (value === undefined) throw new Error(`time zone ${timezone} gave no ${type}`)
    return value
  }
  return {
    year: need('year'),
    month: need('month'),
    day: need('day'),
    hour: need('hour'),
    minute: need('minute'),
    second: need('second'),
  }
}

function offsetAt(ms: number, timezone: string): number {
  const p = wallParts(ms, timezone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

export function localText(ms: number, timezone: string): string {
  const p = wallParts(ms, timezone)
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)} ${pad(p.hour, 2)}:${pad(p.minute, 2)}`
}

export function displayZone(schedule: AlarmSchedule, hubTimezone: string | undefined): string | undefined {
  return schedule.timezone ?? hubTimezone
}

export function timeText(ms: number, zone: string | undefined): string {
  if (zone === undefined) return new Date(ms).toISOString().replace('.000Z', 'Z')
  return `${localText(ms, zone)} ${zone}`
}

function wallToInstant(w: WallParts, timezone: string): number | Refusal {
  const naive = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  const wanted = `${pad(w.year, 4)}-${pad(w.month, 2)}-${pad(w.day, 2)} ${pad(w.hour, 2)}:${pad(w.minute, 2)}`
  const offsets = new Set([offsetAt(naive - DAY_MS, timezone), offsetAt(naive + DAY_MS, timezone)])
  const valid = [...offsets]
    .map((o) => naive - o)
    .filter((candidate) => localText(candidate, timezone) === wanted)
    .sort((x, y) => x - y)
  const first = valid[0]
  return first ?? refuse('alarm_nonexistent_time')
}

function parseWall(m: RegExpExecArray): WallParts | undefined {
  const w: WallParts = {
    year: Number(group(m, 1)),
    month: Number(group(m, 2)),
    day: Number(group(m, 3)),
    hour: Number(group(m, 4)),
    minute: Number(group(m, 5)),
    second: m[6] === undefined ? 0 : Number(m[6]),
  }
  const calendar = new Date(Date.UTC(w.year, w.month - 1, w.day))
  const real = calendar.getUTCFullYear() === w.year && calendar.getUTCMonth() === w.month - 1 && calendar.getUTCDate() === w.day
  return real && w.hour < 24 && w.minute < MINUTES_PER_HOUR && w.second < MINUTES_PER_HOUR ? w : undefined
}

function resolveAt(at: string, zone: string | undefined, ctx: ScheduleContext): AlarmSchedule | Refusal {
  const m = WALL_TIME.exec(at.trim())
  if (m === null) return badSchedule()
  const wall = parseWall(m)
  if (wall === undefined) return badSchedule()
  const offset = m[7]
  let runAt: number
  let timezone: string | undefined
  if (offset !== undefined) {
    runAt = Date.parse(`${group(m, 1)}-${group(m, 2)}-${group(m, 3)}T${group(m, 4)}:${group(m, 5)}:${pad(wall.second, 2)}${offset}`)
    if (Number.isNaN(runAt)) return badSchedule()
  } else {
    timezone = zone ?? ctx.hubTimezone
    if (timezone === undefined) return refuse('alarm_timezone_required')
    if (!isTimeZone(timezone)) return badSchedule()
    const instant = wallToInstant(wall, timezone)
    if (typeof instant !== 'number') return instant
    runAt = instant
  }
  if (runAt <= ctx.now) return refuse('alarm_in_past')
  return timezone === undefined ? { kind: 'once', runAt } : { kind: 'once', runAt, timezone }
}

export function nextAfter(cron: string, timezone: string, after: number): number | undefined {
  const job = new Cron(cron, { timezone, paused: true })
  let next = job.nextRun(new Date(after))
  if (next !== null && next.getTime() <= after) next = job.nextRun(new Date(after + 1))
  return next === null ? undefined : next.getTime()
}

function tooFrequent(cron: string, timezone: string, ctx: ScheduleContext): boolean {
  const minGap = ctx.minIntervalMinutes * MINUTE_MS
  const horizon = ctx.now + GAP_HORIZON_MS
  let previous = nextAfter(cron, timezone, ctx.now)
  while (previous !== undefined && previous <= horizon) {
    const next = nextAfter(cron, timezone, previous)
    if (next === undefined || next > horizon) return false
    if (next - previous < minGap) return true
    previous = next
  }
  return false
}

function resolveCron(cron: string, zone: string | undefined, ctx: ScheduleContext): AlarmSchedule | Refusal {
  const timezone = zone ?? ctx.hubTimezone
  if (timezone === undefined) return refuse('alarm_timezone_required')
  if (!isTimeZone(timezone)) return badSchedule()
  if (cron.trim().split(/\s+/).length !== CRON_FIELDS) return badSchedule()
  let first: number | undefined
  try {
    first = nextAfter(cron, timezone, ctx.now)
  } catch {
    return badSchedule()
  }
  if (first === undefined) return badSchedule()
  if (tooFrequent(cron, timezone, ctx)) return refuse('alarm_too_frequent', { minutes: ctx.minIntervalMinutes })
  return { kind: 'cron', cron, timezone }
}

export function resolveWhen(when: AlarmWhen, ctx: ScheduleContext): AlarmSchedule | Refusal {
  if ('in' in when) {
    const ms = parseDuration(when.in)
    return ms === undefined ? badSchedule() : { kind: 'once', runAt: ctx.now + ms }
  }
  if ('at' in when) return resolveAt(when.at, when.timezone, ctx)
  return resolveCron(when.cron, when.timezone, ctx)
}

export function firstRun(schedule: AlarmSchedule, now: number): number | undefined {
  return schedule.kind === 'once' ? schedule.runAt : nextAfter(schedule.cron, schedule.timezone, now)
}

export function catchUp(schedule: CronSchedule, due: number, now: number): { scheduledFor: number; skipped: number; next: number | undefined } {
  let scheduledFor = due
  let skipped = 0
  let next = nextAfter(schedule.cron, schedule.timezone, scheduledFor)
  while (next !== undefined && next <= now) {
    scheduledFor = next
    skipped += 1
    next = nextAfter(schedule.cron, schedule.timezone, scheduledFor)
  }
  return { scheduledFor, skipped, next }
}
