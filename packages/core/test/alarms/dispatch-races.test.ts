import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { live } from '../control/support'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, alarmTexts, attached, claimRun, fire, idle, noticesOf, runOf, toConversation } from './support'
import type { AlarmRig } from './support'

const HOUR = 3_600_000
const CRON = '0 * * * *'

function flipAfterGate(r: AlarmRig, flip: () => void): void {
  const repo = r.store.alarms
  const original = repo.moveRun.bind(repo)
  repo.moveRun = async (id, from, patch) => {
    const moved = await original(id, from, patch)
    if (patch.state === 'delivering') flip()
    return moved
  }
}

eachStore('a session that starts awaiting after the gate keeps the run waiting and never takes the alarm as the answer', async (env) => {
  const { r, conversationId } = await idle(env)
  flipAfterGate(r, () => {
    r.session('t1@mac').status = 'awaiting_answer'
  })
  const alarm = alarmOf(r, toConversation(conversationId))
  const run = await fire(r, alarm)
  expect((await runOf(r, run)).state).toBe('waiting')
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect((await r.all('t1@mac')).some((m) => m.origin === `alarm:${alarm.id}`)).toBe(false)
  expect(await noticesOf(r, 'alarm_failed')).toHaveLength(0)
})

function flipDuringWrite(r: AlarmRig, flip: () => void): void {
  const original = r.records.createMessage.bind(r.records)
  r.records.createMessage = async (input) => {
    const message = await original(input)
    if (input.origin?.startsWith('alarm:') === true) flip()
    return message
  }
}

eachStore('a session that starts awaiting while the alarm text is being stored does not take it as the answer and the retry stores it once', async (env) => {
  const { r, conversationId } = await idle(env)
  let flips = 0
  flipDuringWrite(r, () => {
    if (flips++ === 0) r.session('t1@mac').status = 'awaiting_answer'
  })
  const run = await fire(r, alarmOf(r, toConversation(conversationId)))
  expect((await runOf(r, run)).state).toBe('waiting')
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(await alarmTexts(r)).toEqual([])
  r.session('t1@mac').status = 'idle'
  await r.alarms.dispatcher.recheck()
  expect((await runOf(r, run)).state).toBe('delivered')
  expect(await alarmTexts(r)).toHaveLength(1)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})

eachStore('a session that ends while the alarm text is being stored fails the run instead of recording it delivered', async (env) => {
  const { r, conversationId } = await idle(env)
  flipDuringWrite(r, () => {
    r.session('t1@mac').status = 'ended'
  })
  const run = await fire(r, alarmOf(r, toConversation(conversationId)))
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_session_not_live' })
  expect(await noticesOf(r, 'alarm_fired')).toHaveLength(0)
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('a session that ends after the gate fails the run instead of recording it delivered', async (env) => {
  const { r, conversationId } = await idle(env)
  flipAfterGate(r, () => {
    r.session('t1@mac').status = 'ended'
  })
  const alarm = alarmOf(r, toConversation(conversationId))
  const run = await fire(r, alarm)
  expect(await runOf(r, run)).toMatchObject({ state: 'failed', errorCode: 'alarm_session_not_live' })
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect((await r.all('t1@mac')).some((m) => m.origin === `alarm:${alarm.id}`)).toBe(false)
  expect(await noticesOf(r, 'alarm_fired')).toHaveLength(0)
})

eachStore('the await timeout does not fail a run that was moved to delivering meanwhile', async (env) => {
  const { r, conversationId } = await idle(env)
  r.session('t1@mac').status = 'awaiting_permission'
  const alarm = alarmOf(r, toConversation(conversationId))
  const run = await fire(r, alarm)
  r.clock.advance(r.config.awaitTimeoutSeconds * 1000 + 1)
  const repo = r.store.alarms
  const original = repo.moveRun.bind(repo)
  repo.moveRun = async (id, from, patch) => {
    const moved = await original(id, from, patch)
    if (patch.state === 'waiting') await original(id, ['waiting'], { state: 'delivering' })
    return moved
  }
  await r.alarms.dispatcher.recheck()
  expect((await runOf(r, run)).state).toBe('delivering')
  expect(await noticesOf(r, 'alarm_failed')).toHaveLength(0)
  expect((await r.store.alarms.get(alarm.id))?.consecutiveFailures).toBe(0)
})

eachStore('finishing a run that is no longer delivering posts nothing', async (env) => {
  const { r, conversationId } = await idle(env)
  const alarm = alarmOf(r, toConversation(conversationId))
  const run = await claimRun(r, alarm)
  const user = r.input.user
  const original = user.userMessage.bind(user)
  user.userMessage = async (intent, origin, unattended) => {
    await r.store.alarms.moveRun(run.id, ['delivering'], { state: 'interrupted' })
    return original(intent, origin, unattended)
  }
  await r.alarms.dispatcher.dispatch(run)
  expect((await runOf(r, run)).state).toBe('interrupted')
  expect(await noticesOf(r, 'alarm_fired')).toHaveLength(0)
  expect((await r.store.alarms.get(alarm.id))?.consecutiveFailures).toBe(0)
})

eachStore('a quiet run that waited offline is delivered late, pushed and shown late in the header', async (env) => {
  const { r, conversationId } = await idle(env)
  await attached(r)
  await r.down('mac')
  const alarm = alarmOf(r, { ...toConversation(conversationId), notifyOnFire: false, schedule: { kind: 'cron', cron: CRON, timezone: 'UTC' } })
  const run = await fire(r, alarm)
  expect((await runOf(r, run)).state).toBe('waiting')
  r.clock.advance(3 * HOUR)
  await r.up('mac', { sessions: [live('t1')] })
  await until(async () => (await runOf(r, run)).state === 'delivered')
  await r.alarms.settled()
  const [late] = await noticesOf(r, 'alarm_fired_late')
  expect(late?.notify).toBe(true)
  expect((await alarmTexts(r))[0]).toContain('late by 180 min')
})

eachStore('a pending one-shot older than lateAfterSeconds on recovery is missed and announced', async (env) => {
  const { r, conversationId } = await idle(env)
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  r.clock.advance(r.config.lateAfterSeconds * 1000 + 1000)
  await r.alarms.dispatcher.recover()
  expect((await runOf(r, run)).state).toBe('missed')
  expect(r.commands('mac', 'inbound')).toEqual([])
  const missed = await noticesOf(r, 'alarm_missed')
  expect(missed).toHaveLength(1)
  expect(missed[0]?.notify).toBe(true)
})

eachStore('without a hub time zone cron and wall-clock alarms are refused and relative ones are shown as an instant', async (env) => {
  const { r, conversationId } = await idle(env, { config: { timezone: undefined } })
  const { service } = r.alarms
  const caller = { kind: 'user' as const, via: 'test' }
  const target = { kind: 'conversation' as const, conversationId }
  expect(await service.create(caller, { when: { cron: '0 9 * * *' }, prompt: 'x', target })).toMatchObject({ ok: false, code: 'alarm_timezone_required' })
  expect(await service.create(caller, { when: { at: '2099-01-01 09:00' }, prompt: 'x', target })).toMatchObject({ ok: false, code: 'alarm_timezone_required' })
  const created = await service.create(caller, { when: { in: '30m' }, prompt: 'x', target })
  if ('ok' in created) throw new Error('relative alarm was refused')
  const summary = service.summary(created)
  expect(summary.timezone).toBeUndefined()
  expect(summary.nextRunLocal).toBe(new Date(created.nextRunAt ?? 0).toISOString().replace('.000Z', 'Z'))
  r.clock.advance(31 * 60_000)
  await r.alarms.scheduler.tick()
  expect(r.commands('mac', 'inbound')[0]?.args.text).toContain(new Date(created.nextRunAt ?? 0).toISOString().replace('.000Z', 'Z'))
})

eachStore('with alarms disabled a hello does not deliver pending runs', async (env) => {
  const { r, conversationId } = await idle(env, { config: { enabled: false } })
  const run = await claimRun(r, alarmOf(r, toConversation(conversationId)))
  await attached(r)
  await r.down('mac')
  await r.up('mac', { sessions: [live('t1')] })
  await r.alarms.settled()
  expect((await runOf(r, run)).state).toBe('pending')
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('a failing recovery is reported and the scheduler still starts', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const repo = r.store.alarms
  const original = repo.openRuns.bind(repo)
  let failed = false
  repo.openRuns = (states) => {
    if (failed) return original(states)
    failed = true
    return Promise.reject(new Error('db down'))
  }
  r.alarms.attach()
  await r.alarms.settled()
  expect(r.logged).toHaveLength(1)
  expect(await noticesOf(r, 'alarm_recovery_failed')).toHaveLength(1)
  const alarm = alarmOf(r, {
    target: { kind: 'session', machineId: 'mac', cwd: '/w/x', provider: 'claude' },
    schedule: { kind: 'once', runAt: r.clock.now() + 1000 },
    nextRunAt: r.clock.now() + 1000,
  })
  await repo.insert(alarm)
  r.alarms.scheduler.rearm()
  await r.alarms.scheduler.settled()
  r.clock.advance(1000)
  await r.alarms.settled()
  expect(await repo.runs(alarm.id)).toHaveLength(1)
  r.alarms.scheduler.stop()
})

eachStore('a stored limit that no longer fits hub.json is dropped at start with a notice naming it', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  await r.control.dashboard.settled()
  await r.store.alarms.setLimitOverrides({ maxActivePerSession: r.config.maxActive + 1, lateAfterSeconds: 99 })
  await attached(r)
  expect(await r.store.alarms.limitOverrides()).toEqual({ lateAfterSeconds: 99 })
  const [notice] = await noticesOf(r, 'alarm_limits_dropped')
  expect(notice?.blocks.find((b) => b.type === 'notice')).toMatchObject({ params: { field: 'maxActivePerSession' } })
  expect((await r.alarms.limits()).lateAfterSeconds).toBe(99)
  expect(r.logged).toEqual([])
})

eachStore('valid stored limits are kept and nothing is announced at start', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  await r.store.alarms.setLimitOverrides({ lateAfterSeconds: 99 })
  await attached(r)
  expect(await r.store.alarms.limitOverrides()).toEqual({ lateAfterSeconds: 99 })
  expect(await noticesOf(r, 'alarm_limits_dropped')).toEqual([])
})

eachStore('a machine revoked by another process is announced once with the count and refreshes the dashboard', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const target = { kind: 'session' as const, machineId: 'srv', cwd: '/w/x', provider: 'claude' }
  const cron = { kind: 'cron' as const, cron: '0 * * * *', timezone: 'UTC' }
  for (const title of ['one', 'two']) {
    await r.store.alarms.insert(alarmOf(r, { title, prompt: title, target, schedule: cron, nextRunAt: r.clock.now() + 3_600_000 }))
  }
  r.alarms.attach()
  await r.alarms.settled()
  const published: unknown[] = []
  r.bus.subscribe(0, (e) => {
    published.push(e)
  })
  await r.control.dashboard.settled()
  const before = published.filter((e) => (e as { type: string }).type === 'dashboard.updated').length
  await r.store.alarms.cancelForMachine('srv', r.clock.now())
  r.clock.advance(r.config.sweepSeconds * 1000)
  await r.alarms.settled()
  await r.control.dashboard.settled()
  const notices = await noticesOf(r, 'alarm_machine_revoked')
  expect(notices).toHaveLength(1)
  expect(notices[0]?.blocks.find((b) => b.type === 'notice')).toMatchObject({ params: { machine: 'srv', count: 2 } })
  expect(published.filter((e) => (e as { type: string }).type === 'dashboard.updated').length).toBeGreaterThan(before)
  r.clock.advance(r.config.sweepSeconds * 1000)
  await r.alarms.settled()
  expect(await noticesOf(r, 'alarm_machine_revoked')).toHaveLength(1)
  r.alarms.stop()
})
