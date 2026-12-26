import type { Locale } from '@scherff/sdk/browser'
import type { JobEntry } from '../api/schemas'
import { translate } from '../i18n/ui'
import type { WebKey } from '../i18n/keys'
import { stamp } from './alarms'
import type { RunTone } from './alarms'

export interface JobSections {
  running: JobEntry[]
  ended: JobEntry[]
  archived: JobEntry[]
}

const STATE_KEYS = {
  running: 'jobs.state_running',
  finished: 'jobs.state_finished',
  failed: 'jobs.state_failed',
  died: 'jobs.state_died',
  stopped: 'jobs.state_stopped',
} as const satisfies Record<JobEntry['state'], WebKey>

const REASON_KEYS = {
  incomplete: 'jobs.state_incomplete',
  lost: 'jobs.state_lost',
} as const satisfies Record<NonNullable<JobEntry['reason']>, WebKey>

const STATE_TONES: Record<JobEntry['state'], RunTone> = {
  running: 'ok',
  finished: 'ok',
  failed: 'error',
  died: 'error',
  stopped: 'neutral',
}

const FULL = 100
const STEP = 1000
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']
const MINUTE_SECONDS = 60

type Transfer = NonNullable<JobEntry['transfer']>

const byActivity = (a: JobEntry, b: JobEntry): number => b.activityAt - a.activityAt

export function jobSections(jobs: JobEntry[]): JobSections {
  const shown = jobs.filter((job) => job.archivedAt === undefined)
  return {
    running: shown.filter((job) => job.state === 'running').sort(byActivity),
    ended: shown.filter((job) => job.state !== 'running').sort(byActivity),
    archived: jobs.filter((job) => job.archivedAt !== undefined).sort(byActivity),
  }
}

function unitOf(bytes: number): number {
  let at = 0
  while (at < UNITS.length - 1 && bytes >= STEP ** (at + 1)) at += 1
  return at
}

function inUnit(locale: Locale, bytes: number, at: number): string {
  const value = bytes / STEP ** at
  return new Intl.NumberFormat(locale, { maximumFractionDigits: value < FULL ? 1 : 0 }).format(value)
}

function transferred(locale: Locale, { bytes, total }: Transfer): string {
  const at = unitOf(total)
  return `${inUnit(locale, bytes, at)} / ${inUnit(locale, total, at)} ${UNITS[at] ?? ''}`
}

export function jobProgress(locale: Locale, job: JobEntry): string {
  if (job.transfer !== undefined) return transferred(locale, job.transfer)
  if (job.total === undefined) return translate(locale, 'jobs.progress', { done: job.done })
  return translate(locale, 'jobs.progress_total', { done: job.done, total: job.total })
}

export function jobPercent(job: JobEntry): number | undefined {
  const done = job.transfer?.bytes ?? job.done + job.fail
  const total = job.transfer?.total ?? job.total
  if (total === undefined || total === 0) return undefined
  return Math.min(FULL, Math.round((done / total) * FULL))
}

export function jobTransferLine(locale: Locale, job: JobEntry): string | undefined {
  const { transfer } = job
  if (job.state !== 'running' || job.unreachable === true || transfer === undefined || transfer.rate === 0) return undefined
  const at = unitOf(transfer.rate)
  const speed = `${inUnit(locale, transfer.rate, at)} ${UNITS[at] ?? ''}/s`
  const left = transfer.total - transfer.bytes
  if (left <= 0) return speed
  return translate(locale, 'jobs.speed_left', { speed, minutes: Math.ceil(left / transfer.rate / MINUTE_SECONDS) })
}

function stateText(locale: Locale, job: JobEntry): string {
  if (job.reason !== undefined) return translate(locale, REASON_KEYS[job.reason])
  if (job.exitCode !== undefined && job.exitCode !== 0) return translate(locale, 'jobs.state_exit', { code: job.exitCode })
  return translate(locale, STATE_KEYS[job.state])
}

function warning(locale: Locale, job: JobEntry, now: number): string | undefined {
  if (job.state !== 'running') return undefined
  if (job.unreachable === true) return translate(locale, 'jobs.state_unreachable', { time: stamp(locale, job.updatedAt, undefined, now) })
  if (job.silent) return translate(locale, 'jobs.state_silent', { time: stamp(locale, job.activityAt, undefined, now) })
  return undefined
}

export function jobState(locale: Locale, job: JobEntry, now: number): { label: string; tone: RunTone } {
  const warned = warning(locale, job, now)
  if (warned !== undefined) return { label: warned, tone: 'warn' }
  return { label: stateText(locale, job), tone: STATE_TONES[job.state] }
}

export function jobUpdated(locale: Locale, job: JobEntry, now: number): string {
  return translate(locale, 'jobs.updated', { time: stamp(locale, job.updatedAt, undefined, now) })
}
