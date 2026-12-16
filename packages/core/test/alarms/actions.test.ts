import { expect } from 'bun:test'
import { newUlid } from '../../src/index'
import { live } from '../control/support'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig } from './support'

const cron = { kind: 'cron' as const, cron: '0 * * * *', timezone: 'UTC' }

async function rig(env: Parameters<typeof alarmRig>[0]) {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  return { r, target: { kind: 'conversation' as const, conversationId: r.conversation('t1@mac') } }
}

eachStore('alarm.pause and alarm.resume change the status and the next run', async (env) => {
  const { r, target } = await rig(env)
  const alarm = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000 })
  await r.store.alarms.insert(alarm)
  expect(await r.alarms.actions['alarm.pause']?.({ type: 'alarm.pause', alarmId: alarm.id })).toEqual({ ok: true })
  expect(await r.store.alarms.get(alarm.id)).toMatchObject({ status: 'paused' })
  expect((await r.store.alarms.get(alarm.id))?.nextRunAt).toBeUndefined()
  expect(await r.alarms.actions['alarm.resume']?.({ type: 'alarm.resume', alarmId: alarm.id })).toEqual({ ok: true })
  const resumed = await r.store.alarms.get(alarm.id)
  expect(resumed?.status).toBe('active')
  expect(resumed?.nextRunAt).toBeGreaterThan(r.clock.now())
})

eachStore('alarm.cancel then alarm.delete removes the alarm', async (env) => {
  const { r, target } = await rig(env)
  const alarm = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000 })
  await r.store.alarms.insert(alarm)
  expect(await r.alarms.actions['alarm.delete']?.({ type: 'alarm.delete', alarmId: alarm.id })).toEqual({ ok: false, code: 'alarm_not_finished' })
  expect(await r.alarms.actions['alarm.cancel']?.({ type: 'alarm.cancel', alarmId: alarm.id })).toEqual({ ok: true })
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('cancelled')
  expect(await r.alarms.actions['alarm.delete']?.({ type: 'alarm.delete', alarmId: alarm.id })).toEqual({ ok: true })
  expect(await r.store.alarms.get(alarm.id)).toBeUndefined()
})

eachStore('an unknown alarm id is refused', async (env) => {
  const r = await alarmRig(env)
  expect(await r.alarms.actions['alarm.cancel']?.({ type: 'alarm.cancel', alarmId: newUlid(r.clock.now()) })).toEqual({ ok: false, code: 'alarm_unknown' })
})

eachStore('every alarm action schedules a dashboard refresh', async (env) => {
  const { r, target } = await rig(env)
  const alarm = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000 })
  await r.store.alarms.insert(alarm)
  const before = (await r.dashboards()).length
  await r.alarms.actions['alarm.pause']?.({ type: 'alarm.pause', alarmId: alarm.id })
  await r.control.dashboard.settled()
  const after = await r.dashboards()
  expect(after.length).toBeGreaterThan(before)
  expect(after.at(-1)?.state.alarms.find((a) => a.id === alarm.id)?.status).toBe('paused')
})
