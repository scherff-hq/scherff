import { expect, test } from 'bun:test'
import { en, jobProgress, jobSections, jobState, jobUpdated, tr } from '../src'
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
