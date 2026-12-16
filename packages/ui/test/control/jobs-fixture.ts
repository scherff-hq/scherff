import type { JobEntry } from '@scherff/client/schemas'

const NOW = Date.now()
const MINUTE = 60_000

export function job(n: number, extra: Partial<JobEntry> = {}): JobEntry {
  return {
    id: `j${String(n)}`,
    machineId: 'm1',
    machineName: 'mac',
    machineOnline: true,
    name: `Job ${String(n)}`,
    state: 'running',
    done: 8,
    fail: 0,
    diff: 0,
    total: 23,
    silent: false,
    startedAt: NOW - 60 * MINUTE,
    activityAt: NOW - n * MINUTE,
    updatedAt: NOW - n * MINUTE,
    ...extra,
  }
}

export const JOBS: JobEntry[] = [
  job(1, { fail: 1, diff: 2, current: 'frame_0042.png' }),
  job(2, { silent: true, activityAt: NOW - 45 * MINUTE }),
  job(3, { state: 'died', endedAt: NOW - MINUTE }),
  job(4, { state: 'finished', done: 23, endedAt: NOW - MINUTE }),
  job(5, { state: 'failed', done: 23, fail: 3, endedAt: NOW - MINUTE }),
  job(6, { state: 'stopped', total: undefined, endedAt: NOW - MINUTE }),
]

export const LONG_JOB = job(7, {
  name: 'nightly-regression-matrix-with-an-unbroken-name'.repeat(2),
  current: '/very/long/unbroken/path/to/the/rendered/frames/frame_0042_final_review.png'.repeat(2),
})
