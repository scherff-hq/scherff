import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { codes, noticesOf, ready, report } from './support'

type Rig = Awaited<ReturnType<typeof ready>>
type JobAction = 'job.archive' | 'job.restore' | 'job.remove'

const act = (r: Rig, type: JobAction, jobId: string, machineId = 'mac') =>
  (r.jobs.actions[type] as (a: { type: JobAction; machineId: string; jobId: string }) => Promise<unknown>)({ type, machineId, jobId })

const entry = async (r: Rig, id: string) => (await r.control.dashboard.state()).jobs.find((j) => j.id === id)

eachStore('job.archive and job.restore toggle archivedAt in the dashboard and survive a restart', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a', state: 'finished', endedAt: 5 })
  expect(await act(r, 'job.archive', 'a')).toEqual({ ok: true })
  expect((await entry(r, 'a'))?.archivedAt).toBe(r.clock.now())
  await r.restart()
  expect((await entry(r, 'a'))?.archivedAt).toBe(r.clock.now())
  expect(await act(r, 'job.restore', 'a')).toEqual({ ok: true })
  expect((await entry(r, 'a'))?.archivedAt).toBeUndefined()
})

eachStore('job.remove drops the job from the dashboard but keeps the record', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a', state: 'finished', endedAt: 5 })
  await report(r, { id: 'b', state: 'failed', endedAt: 6 })
  await act(r, 'job.archive', 'b')
  expect(await act(r, 'job.remove', 'a')).toEqual({ ok: true })
  expect(await act(r, 'job.remove', 'b')).toEqual({ ok: true })
  expect((await r.control.dashboard.state()).jobs).toEqual([])
  expect(await r.store.kv('jobs').get('mac/a')).toMatchObject({ deletedAt: r.clock.now() })
  expect(await act(r, 'job.remove', 'a')).toEqual({ ok: false, code: 'job_unknown' })
  expect(await act(r, 'job.archive', 'a')).toEqual({ ok: false, code: 'job_unknown' })
  expect(await act(r, 'job.archive', 'missing')).toEqual({ ok: false, code: 'job_unknown' })
})

eachStore('an archived running job keeps being watched and still notifies, and stays archived', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a', done: 1 })
  await act(r, 'job.archive', 'a')
  await report(r, { id: 'a', done: 5, fail: 2, current: 'item 5' })
  const shown = await entry(r, 'a')
  expect(shown).toMatchObject({ state: 'running', done: 5, fail: 2, current: 'item 5' })
  expect(shown?.archivedAt).toBeDefined()
  expect(await noticesOf(r, 'job_failed_more')).toHaveLength(1)
  await report(r, { id: 'a', done: 23, fail: 2, state: 'finished', endedAt: 9 })
  expect(await codes(r)).toContain('job_finished')
  expect((await entry(r, 'a'))?.archivedAt).toBeDefined()
})

eachStore('a removed job stays removed when the agent keeps reporting', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a', done: 1, state: 'failed', endedAt: 3 })
  await act(r, 'job.remove', 'a')
  await report(r, { id: 'a', done: 9, state: 'finished', endedAt: 9 })
  expect((await r.control.dashboard.state()).jobs).toEqual([])
  expect(await r.store.kv('jobs').get('mac/a')).toMatchObject({ job: { done: 9, state: 'finished' }, deletedAt: r.clock.now() })
})

eachStore('job.archiveFinished archives every ended job once and leaves running, archived and removed ones', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'run' })
  await report(r, { id: 'ok', state: 'finished', endedAt: 5 })
  await report(r, { id: 'bad', state: 'failed', fail: 2, endedAt: 5 })
  await report(r, { id: 'dead', state: 'died', endedAt: 5 })
  await report(r, { id: 'stop', state: 'stopped', endedAt: 5 })
  await report(r, { id: 'old', state: 'finished', endedAt: 5 })
  await report(r, { id: 'gone', state: 'finished', endedAt: 5 })
  await act(r, 'job.archive', 'old')
  const archivedAt = (await entry(r, 'old'))?.archivedAt
  r.clock.advance(1000)
  await act(r, 'job.remove', 'gone')
  await r.control.dashboard.settled()
  const before = (await r.dashboards()).length
  expect(await r.jobs.actions['job.archiveFinished']?.({ type: 'job.archiveFinished' })).toEqual({ ok: true })
  await r.control.dashboard.settled()
  const after = await r.dashboards()
  expect(after.length).toBe(before + 1)
  const jobs = (await r.control.dashboard.state()).jobs
  expect(
    jobs
      .filter((j) => j.archivedAt !== undefined)
      .map((j) => j.id)
      .sort(),
  ).toEqual(['bad', 'dead', 'ok', 'old', 'stop'])
  expect(jobs.find((j) => j.id === 'run')?.archivedAt).toBeUndefined()
  expect(jobs.find((j) => j.id === 'old')?.archivedAt).toBe(archivedAt)
  expect(await r.store.kv('jobs').get('mac/gone')).not.toHaveProperty('archivedAt')
  const settled = after.length
  await r.jobs.actions['job.archiveFinished']?.({ type: 'job.archiveFinished' })
  await r.control.dashboard.settled()
  expect((await r.dashboards()).length).toBe(settled)
})

eachStore('job archive actions reach the dashboard as a live update', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a' })
  await r.control.dashboard.settled()
  const before = (await r.dashboards()).length
  await act(r, 'job.archive', 'a')
  await r.control.dashboard.settled()
  const after = await r.dashboards()
  expect(after.length).toBeGreaterThan(before)
  expect(after.at(-1)?.state.jobs.find((j) => j.id === 'a')?.archivedAt).toBeDefined()
})

eachStore('job.remove refuses a running job, keeps it visible, and works once it ended', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a', done: 1 })
  expect(await act(r, 'job.remove', 'a')).toEqual({ ok: false, code: 'job_running' })
  expect((await entry(r, 'a'))?.state).toBe('running')
  expect(await r.store.kv('jobs').get('mac/a')).not.toHaveProperty('deletedAt')
  await report(r, { id: 'a', done: 5, state: 'finished', endedAt: 9 })
  expect(await act(r, 'job.remove', 'a')).toEqual({ ok: true })
  expect(await entry(r, 'a')).toBeUndefined()
})
