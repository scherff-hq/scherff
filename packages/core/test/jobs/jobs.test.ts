import { expect } from 'bun:test'
import { JOB_LIST_MAX } from '@scherff/protocol'
import { eachStore } from '../support/stores'
import { MINUTE, SECOND, codes, noticesOf, ready, report, send, snapshot } from './support'

eachStore('a job update is stored and shows in the dashboard with the machine and the session', async (env) => {
  const r = await ready(env)
  await report(r, { done: 8, fail: 1, current: 'linux' })
  const state = await r.control.dashboard.state()
  expect(state.jobs).toHaveLength(1)
  expect(state.jobs[0]).toMatchObject({
    id: 'j1',
    machineId: 'mac',
    machineOnline: true,
    conversationId: r.conversation('t1@mac'),
    name: 'matrix',
    state: 'running',
    done: 8,
    fail: 1,
    current: 'linux',
    total: 23,
  })
  expect(state.jobs[0]?.machineName).toBeDefined()
})

eachStore('the dashboard lists the most recently updated jobs first', async (env) => {
  const r = await ready(env)
  await report(r, { id: 'a', state: 'finished', endedAt: 5 })
  await report(r, { id: 'b' })
  await report(r, { id: 'c' })
  expect((await r.control.dashboard.state()).jobs.map((j) => j.id)).toEqual(['c', 'b', 'a'])
})

eachStore('progress alone makes no notification', async (env) => {
  const r = await ready(env)
  for (let done = 1; done <= 5; done++) await report(r, { done, current: `item ${String(done)}` })
  expect(await codes(r)).toEqual([])
})

eachStore('a failure notifies once with the machine, the name and the counts, and pushes', async (env) => {
  const r = await ready(env)
  await report(r, { done: 4, fail: 1 })
  const notices = await noticesOf(r, 'job_failed_more')
  expect(notices).toHaveLength(1)
  expect(notices[0]?.notify).toBe(true)
  expect((await r.notices()).find((n) => n.code === 'job_failed_more')?.params).toEqual({ name: 'matrix', machine: 'MacBook', fail: 1, progress: '4/23' })
  await report(r, { done: 5, fail: 1 })
  expect(await noticesOf(r, 'job_failed_more')).toHaveLength(1)
})

eachStore('failures arriving in a burst are folded into one notice after the burst window', async (env) => {
  const r = await ready(env, { burstSeconds: 60 })
  await report(r, { fail: 1 })
  expect(await noticesOf(r, 'job_failed_more')).toHaveLength(1)
  await report(r, { fail: 2 })
  await report(r, { fail: 3 })
  await report(r, { fail: 5 })
  expect(await noticesOf(r, 'job_failed_more')).toHaveLength(1)
  r.clock.advance(59 * SECOND)
  await r.jobs.settled()
  expect(await noticesOf(r, 'job_failed_more')).toHaveLength(1)
  r.clock.advance(2 * SECOND)
  await r.jobs.settled()
  const notices = await r.notices()
  const failed = notices.filter((n) => n.code === 'job_failed_more')
  expect(failed.map((n) => n.params?.fail)).toEqual([1, 5])
})

eachStore('a failure after the window notifies at once', async (env) => {
  const r = await ready(env, { burstSeconds: 60 })
  await report(r, { fail: 1 })
  r.clock.advance(61 * SECOND)
  await report(r, { fail: 2 })
  expect((await r.notices()).filter((n) => n.code === 'job_failed_more').map((n) => n.params?.fail)).toEqual([1, 2])
})

eachStore('differences are counted and debounced on their own', async (env) => {
  const r = await ready(env, { burstSeconds: 60 })
  await report(r, { fail: 1 })
  await report(r, { fail: 1, diff: 1 })
  expect(await codes(r)).toEqual(['job_failed_more', 'job_diff_more'])
  await report(r, { fail: 1, diff: 3 })
  expect(await noticesOf(r, 'job_diff_more')).toHaveLength(1)
  r.clock.advance(61 * SECOND)
  await r.jobs.settled()
  expect((await r.notices()).filter((n) => n.code === 'job_diff_more').map((n) => n.params?.diff)).toEqual([1, 3])
})

eachStore('finishing sends one notice with the final counts and nothing for held failures', async (env) => {
  const r = await ready(env, { burstSeconds: 60 })
  await report(r, { done: 5, fail: 1 })
  await report(r, { done: 22, fail: 4 })
  await report(r, { done: 23, fail: 4, diff: 2, state: 'failed', endedAt: 9 })
  expect(await codes(r)).toEqual(['job_failed_more', 'job_failed'])
  expect((await r.notices()).find((n) => n.code === 'job_failed')?.params).toEqual({
    name: 'matrix',
    machine: 'MacBook',
    progress: '23/23',
    fail: 4,
    diff: 2,
  })
  r.clock.advance(5 * MINUTE)
  await r.jobs.settled()
  expect(await codes(r)).toEqual(['job_failed_more', 'job_failed'])
})

eachStore('the same final report twice, as after an agent restart, notifies once', async (env) => {
  const r = await ready(env)
  await report(r, { done: 23, state: 'finished', endedAt: 9 })
  await report(r, { done: 23, state: 'finished', endedAt: 9 })
  expect(await noticesOf(r, 'job_finished')).toHaveLength(1)
})

eachStore('a job that died notifies once as died', async (env) => {
  const r = await ready(env)
  await report(r, { done: 6, state: 'died', endedAt: 9 })
  expect(await codes(r)).toEqual(['job_died'])
  expect((await r.notices())[0]?.params).toMatchObject({ progress: '6/23' })
})

eachStore('a job without a total shows only the done count in the notice', async (env) => {
  const r = await ready(env)
  await report(r, { done: 6, total: undefined, state: 'finished', endedAt: 9 })
  expect((await r.notices()).find((n) => n.code === 'job_finished')?.params?.progress).toBe('6')
})

eachStore('stopping the watch is silent', async (env) => {
  const r = await ready(env)
  await report(r, { done: 6, state: 'stopped', endedAt: 9 })
  expect(await codes(r)).toEqual([])
  expect((await r.control.dashboard.state()).jobs[0]?.state).toBe('stopped')
})

eachStore('silence notifies once per silent spell and again after the log has moved', async (env) => {
  const r = await ready(env)
  r.clock.advance(31 * MINUTE)
  await report(r, { silent: true, activityAt: r.clock.now() - 31 * MINUTE })
  expect(await codes(r)).toEqual(['job_silent'])
  expect((await r.notices())[0]?.params).toMatchObject({ minutes: 31 })
  await report(r, { silent: true, activityAt: r.clock.now() - 31 * MINUTE })
  expect(await codes(r)).toEqual(['job_silent'])
  await report(r, { silent: false, done: 1 })
  await report(r, { silent: true, done: 1 })
  expect(await codes(r)).toEqual(['job_silent', 'job_silent'])
})

eachStore('a hub restart does not notify again for what it already said', async (env) => {
  const r = await ready(env)
  await report(r, { fail: 2, silent: true })
  expect(await codes(r)).toEqual(['job_silent', 'job_failed_more'])
  await r.restart()
  await report(r, { fail: 2, silent: true })
  expect(await codes(r)).toEqual(['job_silent', 'job_failed_more'])
})

eachStore('an older report arriving after a newer one is ignored', async (env) => {
  const r = await ready(env)
  await report(r, { done: 9, updatedAt: 100 })
  send(r, { done: 3, updatedAt: 50 })
  await r.jobs.settled()
  expect((await r.control.dashboard.state()).jobs[0]?.done).toBe(9)
})

eachStore('the same job id on two machines stays two jobs', async (env) => {
  const r = await ready(env)
  await r.up('srv', {})
  await report(r, { done: 1 })
  await report(r, { done: 2 }, 'srv')
  const jobs = (await r.control.dashboard.state()).jobs
  expect(jobs.map((j) => [j.machineId, j.done]).sort()).toEqual([
    ['mac', 1],
    ['srv', 2],
  ])
})

eachStore('finished jobs older than the keep period are removed by the sweep', async (env) => {
  const r = await ready(env, { keepDays: 2 })
  await report(r, { id: 'old', state: 'finished', endedAt: r.clock.now() })
  await report(r, { id: 'live' })
  r.clock.advance(3 * 24 * 60 * MINUTE)
  await report(r, { id: 'live', updatedAt: r.clock.now() })
  await r.store.sweep(r.clock.now())
  expect((await r.control.dashboard.state()).jobs.map((j) => j.id)).toEqual(['live'])
})

eachStore('a running job that has not been reported for longer than the keep period is removed by the sweep', async (env) => {
  const r = await ready(env, { keepDays: 2 })
  await report(r, { id: 'stale', updatedAt: r.clock.now() })
  r.clock.advance(3 * 24 * 60 * MINUTE)
  await r.store.sweep(r.clock.now())
  expect((await r.control.dashboard.state()).jobs).toEqual([])
})

eachStore('the dashboard carries at most the list limit of jobs, the most recently updated ones', async (env) => {
  const r = await ready(env)
  const kv = r.store.kv('jobs')
  for (let i = 1; i <= JOB_LIST_MAX + 5; i++) {
    const job = snapshot({ id: `j${String(i)}`, updatedAt: i })
    await kv.put(`mac/${job.id}`, { machineId: 'mac', job, notified: { fail: 0, diff: 0, silent: false, ended: false } })
  }
  const jobs = (await r.control.dashboard.state()).jobs
  expect(jobs).toHaveLength(JOB_LIST_MAX)
  expect(jobs[0]?.id).toBe(`j${String(JOB_LIST_MAX + 5)}`)
})

eachStore('running jobs are kept before the list limit cuts the ended ones', async (env) => {
  const r = await ready(env)
  const kv = r.store.kv('jobs')
  const put = async (id: string, state: 'running' | 'finished', updatedAt: number): Promise<void> => {
    const job = snapshot({ id, state, updatedAt })
    await kv.put(`mac/${id}`, { machineId: 'mac', job, notified: { fail: 0, diff: 0, silent: false, ended: false } })
  }
  await put('old-running', 'running', 1)
  for (let i = 2; i <= JOB_LIST_MAX + 5; i++) await put(`j${String(i)}`, 'finished', i)
  const jobs = (await r.control.dashboard.state()).jobs
  expect(jobs).toHaveLength(JOB_LIST_MAX)
  expect(jobs[0]?.id).toBe('old-running')
  expect(jobs[1]?.id).toBe(`j${String(JOB_LIST_MAX + 5)}`)
})

eachStore('a job reported by a session the hub does not know still shows without a conversation', async (env) => {
  const r = await ready(env)
  await report(r, { tag: 'unknown' })
  expect((await r.control.dashboard.state()).jobs[0]?.conversationId).toBeUndefined()
})

eachStore('the dashboard is republished when a job changes', async (env) => {
  const r = await ready(env)
  await report(r, { done: 1 })
  await r.control.settled()
  const before = (await r.dashboards()).length
  await report(r, { done: 2 })
  await r.control.settled()
  expect((await r.dashboards()).length).toBeGreaterThan(before)
})
