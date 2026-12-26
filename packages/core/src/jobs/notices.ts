import type { JobSnapshot } from '@scherff/protocol'
import type { NoticeParams } from '@scherff/sdk'

export type NoticeKind =
  | 'job_failed_more'
  | 'job_diff_more'
  | 'job_finished'
  | 'job_failed'
  | 'job_died'
  | 'job_silent'
  | 'job_incomplete'
  | 'job_failed_exit'
  | 'job_unreachable'
  | 'job_lost'

const ENDED_NOTICE = { finished: 'job_finished', failed: 'job_failed', died: 'job_died' } as const

const MINUTE_MS = 60_000

export function endNotice(job: JobSnapshot): NoticeKind | undefined {
  if (job.state === 'running' || job.state === 'stopped') return undefined
  if (job.reason === 'lost') return 'job_lost'
  if (job.reason === 'incomplete') return 'job_incomplete'
  if (job.exitCode !== undefined && job.exitCode !== 0) return 'job_failed_exit'
  return ENDED_NOTICE[job.state]
}

const STEP = 1000
const WHOLE_FROM = 10
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

function sizeProgress({ bytes, total }: NonNullable<JobSnapshot['transfer']>): string {
  let at = 0
  while (at < UNITS.length - 1 && total >= WHOLE_FROM * STEP ** (at + 1)) at += 1
  const inUnit = (value: number): string => String(Math.round(value / STEP ** at))
  return `${inUnit(bytes)}/${inUnit(total)} ${UNITS[at] ?? ''}`
}

function progressOf(job: JobSnapshot): string {
  if (job.transfer !== undefined) return sizeProgress(job.transfer)
  return job.total === undefined ? String(job.done) : `${String(job.done)}/${String(job.total)}`
}

export function noticeParams(code: NoticeKind, job: JobSnapshot, machine: string, now: number, ticketDays: number): NoticeParams {
  const base = { name: job.name, machine }
  const progress = progressOf(job)
  const counts = { ...base, progress, fail: job.fail }
  const full = { ...counts, diff: job.diff }
  const params: Record<NoticeKind, () => NoticeParams> = {
    job_failed_more: () => counts,
    job_diff_more: () => ({ ...base, progress, diff: job.diff }),
    job_finished: () => full,
    job_failed: () => full,
    job_died: () => full,
    job_silent: () => ({ ...base, progress, minutes: Math.floor((now - job.activityAt) / MINUTE_MS) }),
    job_incomplete: () => counts,
    job_failed_exit: () => ({ ...counts, exit: job.exitCode ?? 0 }),
    job_unreachable: () => ({ ...base, minutes: Math.floor((now - job.updatedAt) / MINUTE_MS) }),
    job_lost: () => ({ ...base, days: ticketDays }),
  }
  return params[code]()
}
