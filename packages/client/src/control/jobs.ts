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

const STATE_TONES: Record<JobEntry['state'], RunTone> = {
  running: 'ok',
  finished: 'ok',
  failed: 'error',
  died: 'error',
  stopped: 'neutral',
}

const byActivity = (a: JobEntry, b: JobEntry): number => b.activityAt - a.activityAt

export function jobSections(jobs: JobEntry[]): JobSections {
  const shown = jobs.filter((job) => job.archivedAt === undefined)
  return {
    running: shown.filter((job) => job.state === 'running').sort(byActivity),
    ended: shown.filter((job) => job.state !== 'running').sort(byActivity),
    archived: jobs.filter((job) => job.archivedAt !== undefined).sort(byActivity),
  }
}

export function jobProgress(locale: Locale, job: JobEntry): string {
  if (job.total === undefined) return translate(locale, 'jobs.progress', { done: job.done })
  return translate(locale, 'jobs.progress_total', { done: job.done, total: job.total })
}

export function jobState(locale: Locale, job: JobEntry, now: number): { label: string; tone: RunTone } {
  if (job.state === 'running' && job.silent)
    return { label: translate(locale, 'jobs.state_silent', { time: stamp(locale, job.activityAt, undefined, now) }), tone: 'warn' }
  return { label: translate(locale, STATE_KEYS[job.state]), tone: STATE_TONES[job.state] }
}

export function jobUpdated(locale: Locale, job: JobEntry, now: number): string {
  return translate(locale, 'jobs.updated', { time: stamp(locale, job.updatedAt, undefined, now) })
}
