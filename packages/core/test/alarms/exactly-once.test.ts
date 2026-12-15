import { expect } from 'bun:test'
import { limitsOf, newUlid } from '../../src/index'
import { AlarmScheduler } from '../../src/alarms/scheduler'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, alarmTexts, claimRun, idle, noticesOf, runOf, toConversation } from './support'
import type { AlarmRig } from './support'

const HOUR = 3_600_000
const mac = { kind: 'session' as const, machineId: 'mac', cwd: '/w/demo', provider: 'claude' }

function secondScheduler(r: AlarmRig): AlarmScheduler {
  return new AlarmScheduler({
    repo: r.store.alarms,
    clock: r.clock,
    sweepMs: r.config.sweepSeconds * 1000,
    limits: () => Promise.resolve(limitsOf(r.config)),
    claimed: (run) => r.alarms.dispatcher.dispatch(run),
    missed: (run, alarm) => r.alarms.dispatcher.missed(run, alarm),
    rejected: (alarm, error) => r.alarms.dispatcher.rejected(alarm, error),
    swept: () => Promise.resolve(),
    failure: (e) => {
      throw e
    },
  })
}

eachStore('a timer scan and a sweep at the same moment claim and deliver one occurrence once', async (env) => {
  const { r, conversationId } = await idle(env)
  const alarm = alarmOf(r, toConversation(conversationId))
  await r.store.alarms.insert(alarm)
  await Promise.all([r.alarms.scheduler.tick(), r.alarms.scheduler.tick(), r.alarms.scheduler.tick()])
  await r.alarms.settled()
  expect(await r.store.alarms.runs(alarm.id)).toHaveLength(1)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(await alarmTexts(r)).toHaveLength(1)
})

eachStore('two schedulers on one store claim an occurrence once', async (env) => {
  const { r, conversationId } = await idle(env)
  const other = secondScheduler(r)
  const alarm = alarmOf(r, toConversation(conversationId))
  await r.store.alarms.insert(alarm)
  await Promise.all([r.alarms.scheduler.tick(), other.tick(), other.tick()])
  await r.alarms.settled()
  expect(await r.store.alarms.runs(alarm.id)).toHaveLength(1)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})

eachStore('two cron scans in a row do not deliver the same hour twice', async (env) => {
  const { r, conversationId } = await idle(env)
  const alarm = alarmOf(r, {
    ...toConversation(conversationId),
    schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' },
    nextRunAt: r.clock.now(),
  })
  await r.store.alarms.insert(alarm)
  await r.alarms.scheduler.tick()
  await r.alarms.scheduler.tick()
  await r.alarms.settled()
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  r.clock.advance(HOUR)
  await Promise.all([r.alarms.scheduler.tick(), r.alarms.scheduler.tick()])
  await r.alarms.settled()
  expect(await r.store.alarms.runs(alarm.id)).toHaveLength(2)
  expect(await alarmTexts(r)).toHaveLength(2)
})

eachStore('dispatch, recheck, machineBack and recover racing on one pending run deliver it once', async (env) => {
  const { r, conversationId } = await idle(env)
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await Promise.all([
    r.alarms.dispatcher.dispatch(run),
    r.alarms.dispatcher.dispatch(run),
    r.alarms.dispatcher.recheck(),
    r.alarms.dispatcher.machineBack('mac'),
    r.alarms.dispatcher.recover(),
    r.alarms.dispatcher.recover(),
  ])
  await r.alarms.settled()
  expect((await runOf(r, run)).state).toBe('delivered')
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(await alarmTexts(r)).toHaveLength(1)
})

eachStore('the same race on a new-session target starts one session', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const run = await claimRun(r, alarmOf(r, { target: mac }))
  await Promise.all([
    r.alarms.dispatcher.dispatch(run),
    r.alarms.dispatcher.dispatch(run),
    r.alarms.dispatcher.recheck(),
    r.alarms.dispatcher.machineBack('mac'),
    r.alarms.dispatcher.recover(),
  ])
  await r.alarms.settled()
  expect(r.starts).toHaveLength(1)
  expect((await runOf(r, run)).state).toBe('delivered')
})

eachStore('a reconnect while a start is still running does not start it again', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const release: (() => void)[] = []
  r.startResult.value = () =>
    new Promise((resolve) => {
      release.push(() => {
        resolve({ ok: true, conversationId: newUlid(r.clock.now()) })
      })
    })
  const run = await claimRun(r, alarmOf(r, { target: mac }))
  const first = r.alarms.dispatcher.dispatch(run)
  await until(() => r.starts.length === 1)
  await r.alarms.dispatcher.machineBack('mac')
  await r.alarms.dispatcher.recheck()
  await r.alarms.dispatcher.recover()
  expect(r.starts).toHaveLength(1)
  for (const done of release) done()
  await first
  expect(r.starts).toHaveLength(1)
  expect((await runOf(r, run)).state).toBe('delivered')
  expect(await noticesOf(r, 'alarm_interrupted')).toHaveLength(0)
  expect(await noticesOf(r, 'alarm_fired')).toHaveLength(1)
})

eachStore('a recovery that runs while a delivery is in flight leaves the run delivered and says nothing about an interruption', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const release: (() => void)[] = []
  r.startResult.value = () =>
    new Promise((resolve) => {
      release.push(() => {
        resolve({ ok: true, conversationId: newUlid(r.clock.now()) })
      })
    })
  const run = await claimRun(r, alarmOf(r, { target: mac }))
  const first = r.alarms.dispatcher.dispatch(run)
  await until(() => r.starts.length === 1)
  await r.alarms.dispatcher.recover()
  for (const done of release) done()
  await first
  expect((await runOf(r, run)).state).toBe('delivered')
  expect(await noticesOf(r, 'alarm_interrupted')).toHaveLength(0)
  expect(await noticesOf(r, 'alarm_fired')).toHaveLength(1)
  expect(r.starts).toHaveLength(1)
})

eachStore('a run left delivering by a crash is interrupted and never sent again, however often the hub recovers', async (env) => {
  const { r, conversationId } = await idle(env)
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await r.store.alarms.moveRun(run.id, ['pending'], { state: 'delivering' })
  await r.alarms.dispatcher.recover()
  await r.alarms.dispatcher.recover()
  await r.alarms.dispatcher.machineBack('mac')
  await r.alarms.dispatcher.recheck()
  expect((await runOf(r, run)).state).toBe('interrupted')
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(await noticesOf(r, 'alarm_interrupted')).toHaveLength(1)
})

eachStore('a delivery that throws leaves an unknown outcome, tells the user and is never sent again', async (env) => {
  const { r, conversationId } = await idle(env)
  r.input.user.userMessage = () => Promise.reject(new Error('ack timed out'))
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await r.alarms.dispatcher.dispatch(run)
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_delivery_unknown' })
  expect(await noticesOf(r, 'alarm_failed')).toHaveLength(0)
  const [unsure] = await noticesOf(r, 'alarm_unsure')
  expect(unsure?.notify).toBe(true)
  expect(await noticesOf(r, 'alarm_delivery_unknown')).toHaveLength(1)
  r.input.user.userMessage = () => Promise.resolve({ ok: true })
  await r.alarms.dispatcher.recheck()
  await r.alarms.dispatcher.machineBack('mac')
  await r.alarms.dispatcher.recover()
  await r.alarms.scheduler.tick()
  expect((await runOf(r, run)).state).toBe('failed')
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('a not_ready answer from the delivery is also an unknown outcome and is not retried', async (env) => {
  const { r, conversationId } = await idle(env)
  r.input.user.userMessage = () => Promise.resolve({ ok: false, code: 'not_ready' })
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await r.alarms.dispatcher.dispatch(run)
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_delivery_unknown' })
  await r.alarms.dispatcher.recheck()
  expect((await runOf(r, run)).state).toBe('failed')
})

eachStore('a definite refusal keeps its own code', async (env) => {
  const { r, conversationId } = await idle(env)
  r.input.user.userMessage = () => Promise.resolve({ ok: false, code: 'offline' })
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await r.alarms.dispatcher.dispatch(run)
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'offline' })
})
