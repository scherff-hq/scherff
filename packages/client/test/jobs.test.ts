import { expect, test } from 'bun:test'
import { en, jobPercent, jobProgress, jobSections, jobState, jobTransferLine, jobUpdated, tr } from '../src'
import type { JobEntry } from '../src/api/schemas'

const NOW = Date.UTC(2026, 11, 15, 12, 0)
const MINUTE = 60_000
const DAY = 86_400_000

function entry(extra: Partial<JobEntry> = {}): JobEntry {
  return {
    id: 'j1',
    machineId: 'm1',
    name: 'Render',
    state: 'running',
    done: 8,
    fail: 0,
    diff: 0,
    total: 23,
    silent: false,
    startedAt: NOW - 60 * MINUTE,
    activityAt: NOW - MINUTE,
    updatedAt: NOW - MINUTE,
    ...extra,
  }
}

const clock = (ms: number): string => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(ms)

test('progress reads done over total, or only done when the total is unknown', () => {
  expect(jobProgress('en', entry())).toBe('8 / 23 done')
  expect(jobProgress('en', entry({ total: undefined }))).toBe('8 done')
  expect(jobProgress('tr', entry())).toBe(tr['jobs.progress_total'].replace('{done}', '8').replace('{total}', '23'))
})

test('sections put running jobs first and the most recent activity on top', () => {
  const jobs = [
    entry({ id: 'a', activityAt: 1 }),
    entry({ id: 'b', state: 'finished', endedAt: 5, activityAt: 5 }),
    entry({ id: 'c', activityAt: 9 }),
    entry({ id: 'd', state: 'died', endedAt: 8, activityAt: 8 }),
  ]
  const sections = jobSections(jobs)
  expect(sections.running.map((job) => job.id)).toEqual(['c', 'a'])
  expect(sections.ended.map((job) => job.id)).toEqual(['d', 'b'])
})

test('archived jobs leave running and ended and sit in the archive', () => {
  const sections = jobSections([entry({ id: 'a' }), entry({ id: 'b', archivedAt: 5 }), entry({ id: 'c', state: 'finished', archivedAt: 6, activityAt: 9 })])
  expect(sections.running.map((job) => job.id)).toEqual(['a'])
  expect(sections.ended).toEqual([])
  expect(sections.archived.map((job) => job.id)).toEqual(['b', 'c'])
})

test('state labels and tones cover every state', () => {
  expect(jobState('en', entry(), NOW)).toEqual({ label: en['jobs.state_running'], tone: 'ok' })
  expect(jobState('en', entry({ state: 'finished' }), NOW)).toEqual({ label: en['jobs.state_finished'], tone: 'ok' })
  expect(jobState('en', entry({ state: 'failed', fail: 2 }), NOW)).toEqual({ label: en['jobs.state_failed'], tone: 'error' })
  expect(jobState('en', entry({ state: 'died' }), NOW)).toEqual({ label: en['jobs.state_died'], tone: 'error' })
  expect(jobState('en', entry({ state: 'stopped' }), NOW)).toEqual({ label: en['jobs.state_stopped'], tone: 'neutral' })
  expect(jobState('tr', entry({ state: 'died' }), NOW).label).toBe(tr['jobs.state_died'])
})

test('a silent running job shows since when it wrote last, as a warning', () => {
  const state = jobState('en', entry({ silent: true, activityAt: NOW - 40 * MINUTE }), NOW)
  expect(state.tone).toBe('warn')
  expect(state.label).toBe(en['jobs.state_silent'].replace('{time}', clock(NOW - 40 * MINUTE)))
})

test('silence is ignored once the job has ended', () => {
  expect(jobState('en', entry({ state: 'died', silent: true }), NOW).label).toBe(en['jobs.state_died'])
})

test('the update time is a clock today and a date on other days', () => {
  expect(jobUpdated('en', entry({ updatedAt: NOW - MINUTE }), NOW)).toBe(en['jobs.updated'].replace('{time}', clock(NOW - MINUTE)))
  expect(jobUpdated('en', entry({ updatedAt: NOW - 3 * DAY }), NOW)).toContain('Dec')
})

test('a running job the hub cannot reach says since when, even when it is also silent', () => {
  const job = entry({ unreachable: true, silent: true, updatedAt: NOW - 5 * MINUTE, activityAt: NOW - 40 * MINUTE })
  expect(jobState('en', job, NOW)).toEqual({ label: `no contact since ${clock(NOW - 5 * MINUTE)}`, tone: 'warn' })
  const local = new Intl.DateTimeFormat('tr', { hour: '2-digit', minute: '2-digit' }).format(NOW - 5 * MINUTE)
  expect(jobState('tr', job, NOW).label).toBe(`${local} saatinden beri bağlantı yok`)
})

test('lost contact is ignored once the job has ended', () => {
  expect(jobState('en', entry({ state: 'stopped', unreachable: true }), NOW).label).toBe(en['jobs.state_stopped'])
})

test.each([
  [{ state: 'failed', reason: 'incomplete', exitCode: 0 }, 'ended with items missing', 'eksik bitti'],
  [{ state: 'died', reason: 'lost' }, 'lost', 'kayboldu'],
  [{ state: 'failed', exitCode: 3 }, 'ended with exit code 3', '3 çıkış koduyla bitti'],
] as const)('the end of %o is named in both languages', (extra, english, turkish) => {
  expect(jobState('en', entry(extra), NOW)).toEqual({ label: english, tone: 'error' })
  expect(jobState('tr', entry(extra), NOW)).toEqual({ label: turkish, tone: 'error' })
})

test('a clean exit code keeps the plain state label', () => {
  expect(jobState('en', entry({ state: 'finished', exitCode: 0 }), NOW).label).toBe(en['jobs.state_finished'])
  expect(jobState('en', entry({ state: 'failed', exitCode: 0, fail: 2 }), NOW).label).toBe(en['jobs.state_failed'])
})

test('the bar counts failed items as processed and never passes the end', () => {
  expect(jobPercent(entry({ done: 24, fail: 2, total: 26 }))).toBe(100)
  expect(jobPercent(entry({ done: 8, fail: 1 }))).toBe(39)
  expect(jobPercent(entry({ done: 30, total: 23 }))).toBe(100)
  expect(jobPercent(entry({ total: undefined }))).toBeUndefined()
})

const GB = 1_000_000_000
const MB = 1_000_000

function moving(bytes: number, total: number, rate: number, extra: Partial<JobEntry> = {}): JobEntry {
  return entry({ done: 0, total: undefined, transfer: { bytes, total, rate }, ...extra })
}

test('a transfer counts bytes in the unit of its total', () => {
  const job = moving(3.2 * GB, 12 * GB, 40 * MB)
  expect(jobProgress('en', job)).toBe('3.2 / 12 GB')
  expect(jobProgress('tr', job)).toBe('3,2 / 12 GB')
  expect(jobProgress('en', moving(0, 377 * MB, 0))).toBe('0 / 377 MB')
  expect(jobProgress('en', moving(512, 900, 0))).toBe('512 / 900 B')
  expect(jobPercent(job)).toBe(27)
  expect(jobPercent(moving(0, 0, 0))).toBeUndefined()
})

test('a transfer shows its speed and the time left', () => {
  const job = moving(3.2 * GB, 12 * GB, 40 * MB)
  expect(jobTransferLine('en', job)).toBe('40 MB/s, about 4 min left')
  expect(jobTransferLine('tr', job)).toBe('40 MB/s, yaklaşık 4 dk kaldı')
  expect(jobTransferLine('en', moving(12 * GB, 12 * GB, 40 * MB))).toBe('40 MB/s')
})

test('a transfer without a speed, one that ended and one out of contact have no speed line', () => {
  expect(jobTransferLine('en', moving(GB, 12 * GB, 0))).toBeUndefined()
  expect(jobTransferLine('en', moving(GB, 12 * GB, MB, { state: 'failed' }))).toBeUndefined()
  expect(jobTransferLine('en', moving(GB, 12 * GB, MB, { unreachable: true }))).toBeUndefined()
  expect(jobTransferLine('en', entry())).toBeUndefined()
})
