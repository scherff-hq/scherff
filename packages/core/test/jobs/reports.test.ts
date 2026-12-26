import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { accepted, cards, open, pass, post, reportRequest } from './remote-support'
import { MINUTE, SECOND, codes, ready } from './support'

const DAY = 24 * 60 * MINUTE

const params = async (r: Awaited<ReturnType<typeof ready>>, code: string) => (await r.notices()).filter((n) => n.code === code).map((n) => n.params)

eachStore('the card appears with the first report and follows the counts', async (env) => {
  const r = await ready(env)
  const ticket = await open(r, { total: 26, host: 'ai-box' })
  expect(await cards(r)).toEqual([])
  await accepted(r, ticket, { done: 3, fail: 1, log: 10, now: 'epoch 4/50' })
  const [card] = await cards(r)
  expect(card).toMatchObject({
    id: ticket.id,
    machineId: 'mac',
    conversationId: r.conversation('t1@mac'),
    name: 'matrix',
    state: 'running',
    done: 3,
    fail: 1,
    diff: 0,
    total: 26,
    current: 'epoch 4/50',
    host: 'ai-box',
    silent: false,
  })
  expect(card).not.toHaveProperty('machineOnline')
  const record = (await r.store.kv('jobs').get(`mac/${ticket.id}`)) as { job: { logPath: string } }
  expect(record.job.logPath).toBe(`~/.scherff-jobs/${ticket.id}/log`)
})

eachStore('wrong tokens, unknown ids, other methods and unreadable or large bodies are refused', async (env) => {
  const r = await ready(env)
  const a = await open(r)
  const b = await open(r)
  expect(await post(r, { id: b.id, token: a.token })).toBe(401)
  expect(await post(r, { id: a.id, token: '' })).toBe(401)
  expect(await post(r, { id: 'nope', token: a.token })).toBe(404)
  expect((await r.jobs.report(reportRequest(a, '', 'GET'), a.id)).status).toBe(405)
  expect((await r.jobs.report(reportRequest(a, 'done=x\nfail=0\nlog=0\n'), a.id)).status).toBe(400)
  expect((await r.jobs.report(reportRequest(a, `done=0\nfail=0\nlog=0\nnow=${'x'.repeat(4096)}\n`), a.id)).status).toBe(413)
  expect(await cards(r)).toEqual([])
})

eachStore('a revoked machine is refused while running and after the end', async (env) => {
  const r = await ready(env)
  const running = await open(r)
  const ended = await open(r)
  await accepted(r, running)
  await accepted(r, ended, { exit: 0 })
  const revoked = r.machines.splice(0, 1)
  try {
    expect(await post(r, running)).toBe(401)
    expect(await post(r, ended, { exit: 0 })).toBe(404)
  } finally {
    r.machines.unshift(...revoked)
  }
})

eachStore('a clean exit finishes the job, and repeating the end report notifies once', async (env) => {
  const r = await ready(env)
  const ticket = await open(r, { total: 2, host: 'ai-box' })
  await accepted(r, ticket, { done: 2, exit: 0 })
  await accepted(r, ticket, { done: 2, exit: 0 })
  expect(await post(r, ticket, { done: 2 })).toBe(410)
  expect(await post(r, { id: ticket.id, token: 'other' }, { exit: 0 })).toBe(401)
  expect(await codes(r)).toEqual(['job_finished'])
  expect(await params(r, 'job_finished')).toEqual([{ name: 'matrix', machine: 'ai-box', progress: '2/2', fail: 0, diff: 0 }])
  expect((await cards(r))[0]).toMatchObject({ state: 'finished', exitCode: 0 })
  expect(await r.store.kv('job_tickets').list('')).toEqual([])
})

eachStore('an exit code, missing items and failed items each have their own end notice', async (env) => {
  const r = await ready(env)
  await accepted(r, await open(r, { total: 7 }), { done: 2, exit: 3 })
  await accepted(r, await open(r, { total: 7 }), { done: 2, exit: 0 })
  await accepted(r, await open(r, { total: 7 }), { done: 5, fail: 2, exit: 0 })
  expect(await codes(r)).toEqual(['job_failed_exit', 'job_incomplete', 'job_failed'])
  expect(await params(r, 'job_failed_exit')).toEqual([{ name: 'matrix', machine: 'MacBook', exit: 3, progress: '2/7', fail: 0 }])
  expect(await params(r, 'job_incomplete')).toEqual([{ name: 'matrix', machine: 'MacBook', progress: '2/7', fail: 0 }])
  const reasons = (await cards(r)).map((c) => [c.state, c.exitCode, c.reason])
  expect(reasons).toContainEqual(['failed', 3, undefined])
  expect(reasons).toContainEqual(['failed', 0, 'incomplete'])
  expect(reasons).toContainEqual(['failed', 0, undefined])
})

eachStore('activity moves only with the log, and a quiet log is silent', async (env) => {
  const r = await ready(env)
  const start = r.clock.now()
  const ticket = await open(r, { silenceMinutes: 2 })
  await accepted(r, ticket, { log: 5 })
  await pass(r, MINUTE)
  await accepted(r, ticket, { log: 5 })
  expect((await cards(r))[0]).toMatchObject({ activityAt: start, updatedAt: start + MINUTE, silent: false })
  await pass(r, MINUTE)
  await accepted(r, ticket, { log: 5 })
  expect((await cards(r))[0]).toMatchObject({ activityAt: start, silent: true })
  expect(await params(r, 'job_silent')).toEqual([{ name: 'matrix', machine: 'MacBook', minutes: 2, progress: '0' }])
  await accepted(r, ticket, { log: 9 })
  expect((await cards(r))[0]).toMatchObject({ activityAt: start + 2 * MINUTE, silent: false })
})

eachStore('a job that was silent before contact was lost is not told silent again', async (env) => {
  const r = await ready(env)
  const ticket = await open(r, { silenceMinutes: 1 })
  await accepted(r, ticket)
  await pass(r, 2 * MINUTE)
  await accepted(r, ticket)
  await pass(r, 5 * MINUTE)
  await accepted(r, ticket)
  expect(await codes(r)).toEqual(['job_silent', 'job_unreachable'])
})

eachStore('hub restarts do not extend the life of a job key', async (env) => {
  const r = await ready(env, { checkSeconds: 3600 })
  const ticket = await open(r)
  await accepted(r, ticket)
  await pass(r, 4 * DAY, 60 * MINUTE)
  await r.restart()
  await pass(r, 3 * DAY, 60 * MINUTE)
  expect(await codes(r)).toContain('job_lost')
  expect(await post(r, ticket)).toBe(410)
})

eachStore('lost contact is told once per spell and a report clears it', async (env) => {
  const r = await ready(env)
  const start = r.clock.now()
  const ticket = await open(r, { host: 'ai-box' })
  await accepted(r, ticket)
  await pass(r, 179 * SECOND)
  expect(await codes(r)).toEqual([])
  await pass(r, 2 * SECOND)
  expect(await params(r, 'job_unreachable')).toEqual([{ name: 'matrix', machine: 'ai-box', minutes: 3 }])
  expect((await cards(r))[0]).toMatchObject({ state: 'running', unreachable: true, updatedAt: start })
  await pass(r, 10 * MINUTE)
  expect(await codes(r)).toEqual(['job_unreachable'])
  await accepted(r, ticket)
  expect((await cards(r))[0]).not.toHaveProperty('unreachable')
  await pass(r, 4 * MINUTE)
  expect(await codes(r)).toEqual(['job_unreachable', 'job_unreachable'])
})

eachStore('seven days without contact closes the job as lost', async (env) => {
  const r = await ready(env, { checkSeconds: 3600 })
  const start = r.clock.now()
  const ticket = await open(r)
  await accepted(r, ticket, { done: 4 })
  await pass(r, 7 * DAY, 60 * MINUTE)
  expect((await cards(r))[0]).toMatchObject({ state: 'died', reason: 'lost', done: 4, endedAt: start + 7 * DAY })
  expect((await cards(r))[0]).not.toHaveProperty('unreachable')
  expect(await params(r, 'job_lost')).toEqual([{ name: 'matrix', machine: 'MacBook', days: 7 }])
  expect(await post(r, ticket, { exit: 0 })).toBe(410)
})

eachStore('after a hub restart contact counts from the start of the hub', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  await accepted(r, ticket)
  r.jobs.stop()
  await pass(r, 10 * MINUTE)
  await r.restart()
  await pass(r, 179 * SECOND)
  expect(await codes(r)).toEqual([])
  await pass(r, 2 * SECOND)
  expect(await codes(r)).toEqual(['job_unreachable'])
})

eachStore('a transfer shows bytes and the rate of the last minute', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  const rate = async () => (await cards(r))[0]?.transfer?.rate
  await accepted(r, ticket, { bytes: 0, total: 10_000 })
  expect(await rate()).toBe(0)
  await pass(r, 10 * SECOND)
  await accepted(r, ticket, { bytes: 1000, total: 10_000 })
  expect(await rate()).toBe(100)
  await pass(r, 10 * SECOND)
  await accepted(r, ticket, { bytes: 4000, total: 10_000 })
  expect(await rate()).toBe(200)
  await pass(r, 60 * SECOND)
  await accepted(r, ticket, { bytes: 10_000, total: 10_000 })
  expect(await rate()).toBe(100)
  expect((await cards(r))[0]?.transfer).toEqual({ bytes: 10_000, total: 10_000, rate: 100 })
})

eachStore('the first sizes of a transfer already have a rate, also after a hub restart', async (env) => {
  const r = await ready(env)
  const ticket = await open(r)
  const rate = async () => (await cards(r))[0]?.transfer?.rate
  await accepted(r, ticket)
  await pass(r, 10 * SECOND)
  await accepted(r, ticket, { bytes: 5000, total: 20_000 })
  expect(await rate()).toBe(500)
  r.jobs.stop()
  await r.restart()
  await pass(r, 10 * SECOND)
  await accepted(r, ticket, { bytes: 7000, total: 20_000 })
  expect(await rate()).toBe(200)
})

eachStore('the end notice of a transfer tells its size', async (env) => {
  const r = await ready(env)
  await accepted(r, await open(r), { bytes: 57_671_680, total: 57_671_680, exit: 0 })
  await accepted(r, await open(r), { bytes: 1_500_000_000, total: 3_000_000_000, exit: 20 })
  await accepted(r, await open(r), { bytes: 0, total: 0, exit: 0 })
  expect((await params(r, 'job_finished')).map((p) => p?.progress)).toEqual(['58/58 MB', '0/0 B'])
  expect((await params(r, 'job_failed_exit')).map((p) => p?.progress)).toEqual(['1500/3000 MB'])
})
