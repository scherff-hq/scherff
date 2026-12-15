import { expect } from 'bun:test'
import { newUlid } from '../../src/index'
import { live } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, alarmTexts, attached, claimRun, fire, idle, noticesOf, onSession, runOf, toConversation } from './support'

const HOUR = 3_600_000
const CRON = '0 * * * *'

eachStore('live idle conversation receives header and prompt with origin alarm:<id>', async (env) => {
  const { r, conversationId } = await idle(env)
  const alarm = alarmOf(r, toConversation(conversationId))
  const run = await fire(r, alarm)
  expect(r.commands('mac', 'inbound').map((c) => c.args.text)).toEqual(['[Alarm "ping", scheduled 2023-11-14 22:13 UTC]\ncheck the build'])
  const sent = (await r.all('t1@mac')).find((m) => m.origin === `alarm:${alarm.id}`)
  expect(sent?.author).toEqual({ kind: 'user' })
  expect(await runOf(r, run)).toMatchObject({ state: 'delivered', conversationId })
  const fired = await noticesOf(r, 'alarm_fired')
  expect(fired).toHaveLength(1)
  expect(fired[0]?.notify).toBe(true)
})

eachStore('busy session puts it in the held queue', async (env) => {
  const { r, conversationId } = await idle(env)
  r.busy('t1@mac')
  const run = await fire(r, alarmOf(r, toConversation(conversationId)))
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect((await r.all('t1@mac')).some((m) => m.blocks.some((b) => b.type === 'held'))).toBe(true)
  expect((await runOf(r, run)).state).toBe('delivered')
})

eachStore('awaiting session keeps the run waiting and never calls route', async (env) => {
  const { r, conversationId } = await idle(env)
  r.session('t1@mac').status = 'awaiting_permission'
  const alarm = alarmOf(r, toConversation(conversationId))
  const run = await fire(r, alarm)
  expect((await runOf(r, run)).state).toBe('waiting')
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect((await r.all('t1@mac')).some((m) => m.origin === `alarm:${alarm.id}`)).toBe(false)
  await r.alarms.dispatcher.recheck()
  expect((await runOf(r, run)).state).toBe('waiting')
  r.clock.advance(r.config.awaitTimeoutSeconds * 1000 + 1)
  await r.alarms.dispatcher.recheck()
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_session_blocked' })
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(r.session('t1@mac').status).toBe('awaiting_permission')
  expect(await noticesOf(r, 'alarm_session_blocked')).toHaveLength(1)
})

eachStore('live origin wins over a keep successor', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  env.clock.advance(10)
  await r.up('srv', { sessions: [live('t2')] })
  await r.store.conversations.update(onSession(r, 't2@srv'), { rolledFrom: onSession(r, 't1@mac') })
  const run = await fire(r, alarmOf(r, toConversation(onSession(r, 't1@mac'))))
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(r.commands('srv', 'inbound')).toEqual([])
  expect((await runOf(r, run)).conversationId).toBe(onSession(r, 't1@mac'))
})

eachStore('fork picks the newest live child', async (env) => {
  const r = await alarmRig(env)
  await r.up('srv', { sessions: [live('t2')] })
  env.clock.advance(10)
  await r.up('mac', { sessions: [live('t1', { status: 'ended' }), live('t3')] })
  const root = onSession(r, 't1@mac')
  await r.store.conversations.update(onSession(r, 't2@srv'), { rolledFrom: root })
  await r.store.conversations.update(onSession(r, 't3@mac'), { rolledFrom: root })
  const run = await fire(r, alarmOf(r, toConversation(root)))
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(r.commands('srv', 'inbound')).toEqual([])
  expect((await runOf(r, run)).conversationId).toBe(onSession(r, 't3@mac'))
})

eachStore('none live fails alarm_session_not_live with a resume button', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1', { status: 'ended' })] })
  const conversationId = onSession(r, 't1@mac')
  const run = await fire(r, alarmOf(r, toConversation(conversationId)))
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_session_not_live' })
  const [failed] = await noticesOf(r, 'alarm_failed')
  expect(failed?.notify).toBe(true)
  expect(failed?.actions.flat().map((b) => b.action)).toEqual([{ type: 'session.resume', conversationId }])
})

eachStore('offline machine makes the run waiting and pushes alarm_queued once', async (env) => {
  const { r, conversationId } = await idle(env)
  await r.down('mac')
  const run = await fire(r, alarmOf(r, toConversation(conversationId)))
  expect(await runOf(r, run)).toMatchObject({ state: 'waiting', machineId: 'mac' })
  await r.alarms.dispatcher.recheck()
  await r.alarms.dispatcher.recheck()
  const queued = await noticesOf(r, 'alarm_queued')
  expect(queued).toHaveLength(1)
  expect(queued[0]?.notify).toBe(true)
})

eachStore('hello flushes waiting runs in scheduled order', async (env) => {
  const { r, conversationId } = await idle(env)
  await attached(r)
  await r.down('mac')
  const later = alarmOf(r, {
    ...toConversation(conversationId),
    prompt: 'second',
    schedule: { kind: 'once', runAt: r.clock.now() - 10_000 },
    nextRunAt: r.clock.now() - 10_000,
  })
  const earlier = alarmOf(r, {
    ...toConversation(conversationId),
    prompt: 'first',
    schedule: { kind: 'once', runAt: r.clock.now() - 20_000 },
    nextRunAt: r.clock.now() - 20_000,
  })
  await r.store.alarms.insert(later)
  await r.store.alarms.insert(earlier)
  await r.alarms.scheduler.tick()
  expect(r.commands('mac', 'inbound')).toEqual([])
  await r.up('mac', { sessions: [live('t1')] })
  await until(async () => (await alarmTexts(r)).length === 2)
  await r.alarms.settled()
  expect((await alarmTexts(r)).map((text) => text.split('\n')[1])).toEqual(['first', 'second'])
})

eachStore('session not back within reconnectTimeoutSeconds fails', async (env) => {
  const { r, conversationId } = await idle(env)
  await attached(r)
  await r.down('mac')
  const run = await fire(r, alarmOf(r, { ...toConversation(conversationId), schedule: { kind: 'cron', cron: CRON, timezone: 'UTC' } }))
  await r.up('mac', { sessions: [] })
  await r.alarms.settled()
  expect((await runOf(r, run)).state).toBe('waiting')
  r.clock.advance(r.config.reconnectTimeoutSeconds * 1000 + 1)
  await r.alarms.dispatcher.recheck()
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_session_not_live' })
})

eachStore('waiting one-shot older than lateAfterSeconds on reconnect is missed', async (env) => {
  const { r, conversationId } = await idle(env)
  await attached(r)
  await r.down('mac')
  const run = await fire(r, alarmOf(r, toConversation(conversationId)))
  r.clock.advance(r.config.lateAfterSeconds * 1000 + 1000)
  await r.up('mac', { sessions: [live('t1')] })
  await until(async () => (await runOf(r, run)).state === 'missed')
  await r.alarms.settled()
  expect(r.commands('mac', 'inbound')).toEqual([])
  const missed = await noticesOf(r, 'alarm_missed')
  expect(missed).toHaveLength(1)
  expect(missed[0]?.notify).toBe(true)
})

eachStore('newer occurrence supersedes the waiting run', async (env) => {
  const { r, conversationId } = await idle(env)
  await r.down('mac')
  const alarm = alarmOf(r, { ...toConversation(conversationId), schedule: { kind: 'cron', cron: CRON, timezone: 'UTC' } })
  const first = await fire(r, alarm)
  expect((await runOf(r, first)).state).toBe('waiting')
  r.clock.advance(HOUR)
  await r.alarms.scheduler.tick()
  const runs = await r.store.alarms.runs(alarm.id)
  expect(runs.map((x) => x.state).sort()).toEqual(['superseded', 'waiting'])
  await r.up('mac', { sessions: [live('t1')] })
  await r.alarms.dispatcher.recheck()
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})

eachStore('delivering becomes interrupted on recover and is not redelivered', async (env) => {
  const { r, conversationId } = await idle(env)
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await r.store.alarms.moveRun(run.id, ['pending'], { state: 'delivering' })
  await r.alarms.dispatcher.recover()
  expect((await runOf(r, run)).state).toBe('interrupted')
  expect(r.commands('mac', 'inbound')).toEqual([])
  const interrupted = await noticesOf(r, 'alarm_interrupted')
  expect(interrupted).toHaveLength(1)
  expect(interrupted[0]?.notify).toBe(true)
})

eachStore('pending is dispatched on recover', async (env) => {
  const { r, conversationId } = await idle(env)
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await r.alarms.dispatcher.recover()
  expect((await runOf(r, run)).state).toBe('delivered')
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})

eachStore('five failures pause the alarm and post alarm_auto_paused', async (env) => {
  const r = await alarmRig(env, { limits: { pauseAfterFailures: 3 } })
  await r.up('mac')
  r.startResult.value = () => Promise.resolve({ ok: false, code: 'not_ready' })
  const alarm = alarmOf(r, {
    target: { kind: 'session', machineId: 'mac', cwd: '/w/demo', provider: 'claude' },
    schedule: { kind: 'cron', cron: CRON, timezone: 'UTC' },
  })
  await fire(r, alarm)
  for (let n = 1; n < r.config.pauseAfterFailures; n++) {
    expect((await r.store.alarms.get(alarm.id))?.status).toBe('active')
    r.clock.advance(HOUR)
    await r.alarms.scheduler.tick()
  }
  expect(await r.store.alarms.get(alarm.id)).toMatchObject({ status: 'paused', consecutiveFailures: r.config.pauseAfterFailures })
  const reported = [...(await noticesOf(r, 'alarm_failed')), ...(await noticesOf(r, 'alarm_unsure'))]
  expect(reported).toHaveLength(r.config.pauseAfterFailures)
  const paused = await noticesOf(r, 'alarm_auto_paused')
  expect(paused).toHaveLength(1)
  expect(paused[0]?.notify).toBe(true)
})

eachStore('a start that never sent the prompt is a definite failure that says so and does not claim an unknown outcome', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  r.startResult.value = () => Promise.resolve({ ok: false, code: 'session_not_started' })
  const run = await fire(r, alarmOf(r, { target: { kind: 'session', machineId: 'mac', cwd: '/w/demo', provider: 'claude' } }))
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'session_not_started' })
  expect(await noticesOf(r, 'alarm_failed')).toHaveLength(1)
  expect(await noticesOf(r, 'alarm_unsure')).toHaveLength(0)
  expect(await noticesOf(r, 'alarm_delivery_unknown')).toHaveLength(0)
  expect(await noticesOf(r, 'session_not_started')).toHaveLength(1)
})

eachStore('new-session target calls start with remember false, serialised per machine and folder', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const release: (() => void)[] = []
  r.startResult.value = () =>
    new Promise((resolve) => {
      release.push(() => {
        resolve({ ok: true, conversationId: newUlid(r.clock.now()) })
      })
    })
  const target = (cwd: string) => ({ kind: 'session' as const, machineId: 'mac', cwd, provider: 'claude', accountId: 'ab12cd34' })
  const one = alarmOf(r, { target: target('/w/demo'), title: 'one' })
  const two = alarmOf(r, { target: target('/w/demo'), title: 'two' })
  const other = alarmOf(r, { target: target('/w/other'), title: 'other', prompt: 'elsewhere' })
  const runOne = await claimRun(r, one)
  const runTwo = await claimRun(r, two)
  const runOther = await claimRun(r, other)
  const runs = [runOne, runTwo, runOther]
  const done = [r.alarms.dispatcher.dispatch(runOne)]
  await until(() => r.starts.length === 1)
  done.push(r.alarms.dispatcher.dispatch(runTwo), r.alarms.dispatcher.dispatch(runOther))
  await until(() => r.starts.length === 2)
  await r.flow.settled()
  expect(r.starts.map((s) => s.cwd)).toEqual(['/w/demo', '/w/other'])
  release[0]?.()
  await until(() => r.starts.length === 3)
  release[1]?.()
  release[2]?.()
  await Promise.all(done)
  expect(r.starts[0]).toMatchObject({
    machineId: 'mac',
    cwd: '/w/demo',
    name: 'one',
    origin: `alarm:${one.id}`,
    provider: 'claude',
    accountId: 'ab12cd34',
    remember: false,
    files: [],
    prompt: '[Alarm "one", scheduled 2023-11-14 22:13 UTC]\ncheck the build',
  })
  expect(r.starts[2]?.name).toBe('two')
  for (const run of runs) expect((await runOf(r, run)).state).toBe('delivered')
})

eachStore('unregistered machine cancels the alarm with alarm_target_gone', async (env) => {
  const r = await alarmRig(env)
  const alarm = alarmOf(r, { target: { kind: 'session', machineId: 'ghost', cwd: '/w/x', provider: 'claude' } })
  const run = await fire(r, alarm)
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_target_gone' })
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('cancelled')
  const cancelled = await noticesOf(r, 'alarm_target_cancelled')
  expect(cancelled).toHaveLength(1)
  expect(cancelled[0]?.notify).toBe(true)
})

eachStore('quiet alarm fires without notify, a late one notifies', async (env) => {
  const { r, conversationId } = await idle(env)
  await fire(r, alarmOf(r, { ...toConversation(conversationId), notifyOnFire: false }))
  const [quiet] = await noticesOf(r, 'alarm_fired')
  expect(quiet?.notify).toBe(false)
  const late = alarmOf(r, {
    ...toConversation(conversationId),
    notifyOnFire: false,
    schedule: { kind: 'cron', cron: CRON, timezone: 'UTC' },
    nextRunAt: r.clock.now() - 2 * HOUR,
  })
  const run = await fire(r, late)
  expect((await runOf(r, run)).late).toBe(true)
  const [loud] = await noticesOf(r, 'alarm_fired_late')
  expect(loud?.notify).toBe(true)
  expect((await alarmTexts(r))[1]).toContain('late by')
})
