import { expect } from 'bun:test'
import { newUlid } from '../../src/index'
import { live } from '../control/support'
import { eachStore } from '../support/stores'
import { openDb } from '../../src/store/db'
import { alarmOf, alarmRig, claimRun, fire, runOf } from './support'

const cron = { kind: 'cron' as const, cron: '0 * * * *', timezone: 'UTC' }

async function rig(env: Parameters<typeof alarmRig>[0]) {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  return { r, target: { kind: 'conversation' as const, conversationId: r.conversation('t1@mac') } }
}

type AlarmAction = 'alarm.archive' | 'alarm.restore' | 'alarm.remove'

const act = (r: Awaited<ReturnType<typeof alarmRig>>, type: AlarmAction, alarmId: string) =>
  (r.alarms.actions[type] as (a: { type: AlarmAction; alarmId: string }) => Promise<unknown>)({ type, alarmId })

eachStore('alarm.archive and alarm.restore toggle archivedAt and show in the dashboard', async (env) => {
  const { r, target } = await rig(env)
  const alarm = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000 })
  await r.store.alarms.insert(alarm)
  expect(await act(r, 'alarm.archive', alarm.id)).toEqual({ ok: true })
  expect((await r.store.alarms.get(alarm.id))?.archivedAt).toBe(r.clock.now())
  await r.control.dashboard.settled()
  expect((await r.dashboards()).at(-1)?.state.alarms.find((a) => a.id === alarm.id)?.archivedAt).toBe(r.clock.now())
  expect(await act(r, 'alarm.restore', alarm.id)).toEqual({ ok: true })
  expect((await r.store.alarms.get(alarm.id))?.archivedAt).toBeUndefined()
  await r.control.dashboard.settled()
  expect((await r.dashboards()).at(-1)?.state.alarms.find((a) => a.id === alarm.id)?.archivedAt).toBeUndefined()
})

eachStore('alarm.remove hides the alarm everywhere, archived or not, and keeps the row', async (env) => {
  const { r, target } = await rig(env)
  const plain = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000, prompt: 'plain' })
  const archived = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000, prompt: 'archived' })
  await r.store.alarms.insert(plain)
  await r.store.alarms.insert(archived)
  await act(r, 'alarm.archive', archived.id)
  expect(await act(r, 'alarm.remove', plain.id)).toEqual({ ok: true })
  expect(await act(r, 'alarm.remove', archived.id)).toEqual({ ok: true })
  await r.control.dashboard.settled()
  expect((await r.dashboards()).at(-1)?.state.alarms).toEqual([])
  expect(await r.store.alarms.list()).toEqual([])
  expect(await r.store.alarms.get(plain.id)).toMatchObject({ deletedAt: r.clock.now(), status: 'cancelled' })
  expect(await act(r, 'alarm.remove', plain.id)).toEqual({ ok: false, code: 'alarm_unknown' })
  expect(await act(r, 'alarm.archive', archived.id)).toEqual({ ok: false, code: 'alarm_unknown' })
})

eachStore('a removed alarm does not fire and an archived active alarm does', async (env) => {
  const { r, target } = await rig(env)
  const removed = alarmOf(r, { target, prompt: 'removed one' })
  const archived = alarmOf(r, { target, prompt: 'archived one' })
  await r.store.alarms.insert(removed)
  await r.store.alarms.insert(archived)
  await act(r, 'alarm.remove', removed.id)
  await act(r, 'alarm.archive', archived.id)
  r.clock.advance(1000)
  await r.alarms.scheduler.tick()
  expect(await r.store.alarms.runs(removed.id)).toEqual([])
  expect(await r.store.alarms.runs(archived.id)).toHaveLength(1)
  const texts = r.commands('mac', 'inbound').map((c) => String(c.args.text))
  expect(texts).toHaveLength(1)
  expect(texts[0]).toContain('archived one')
  expect(texts.join('')).not.toContain('removed one')
})

eachStore('removing an alarm that already queued a run supersedes the run', async (env) => {
  const { r, target } = await rig(env)
  await r.down('mac')
  const alarm = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() })
  const run = await fire(r, alarm)
  expect(run.state).toBe('waiting')
  await act(r, 'alarm.remove', alarm.id)
  expect((await r.store.alarms.runs(alarm.id)).map((x) => x.state)).toEqual(['superseded'])
  await r.up('mac', { sessions: [live('t1')] })
  await r.alarms.dispatcher.recheck()
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('alarm.archiveFinished archives only spent one-shot alarms in one dashboard refresh', async (env) => {
  const { r, target } = await rig(env)
  const spent = alarmOf(r, { target, status: 'done', prompt: 'spent' })
  const recurring = alarmOf(r, { target, schedule: cron, nextRunAt: r.clock.now() + 60_000, prompt: 'recurring' })
  const upcoming = alarmOf(r, { target, schedule: { kind: 'once', runAt: r.clock.now() + 60_000 }, nextRunAt: r.clock.now() + 60_000, prompt: 'later' })
  for (const a of [spent, recurring, upcoming]) await r.store.alarms.insert(a)
  await r.control.dashboard.settled()
  const before = (await r.dashboards()).length
  expect(await r.alarms.actions['alarm.archiveFinished']?.({ type: 'alarm.archiveFinished' })).toEqual({ ok: true })
  await r.control.dashboard.settled()
  const after = await r.dashboards()
  expect(after.length).toBe(before + 1)
  const archivedIds = after
    .at(-1)
    ?.state.alarms.filter((a) => a.archivedAt !== undefined)
    .map((a) => a.id)
  expect(archivedIds).toEqual([spent.id])
  const none = after.length
  await r.alarms.actions['alarm.archiveFinished']?.({ type: 'alarm.archiveFinished' })
  await r.control.dashboard.settled()
  expect((await r.dashboards()).length).toBe(none)
})

eachStore('archive actions refuse an unknown alarm', async (env) => {
  const r = await alarmRig(env)
  expect(await act(r, 'alarm.archive', newUlid(r.clock.now()))).toEqual({ ok: false, code: 'alarm_unknown' })
  expect(await act(r, 'alarm.remove', newUlid(r.clock.now()))).toEqual({ ok: false, code: 'alarm_unknown' })
})

eachStore('a pending run of an alarm removed after it was claimed is superseded and never delivered', async (env) => {
  const { r, target } = await rig(env)
  const alarm = alarmOf(r, { target, schedule: { kind: 'once', runAt: r.clock.now() }, nextRunAt: r.clock.now(), prompt: 'removed late' })
  const run = await claimRun(r, alarm)
  const db = await openDb(env.url, env.home)
  try {
    await db.sql`update alarms set deleted_at = ${r.clock.now()} where id = ${alarm.id}`
  } finally {
    await db.sql.close()
  }
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('done')
  await r.alarms.dispatcher.recheck()
  expect((await runOf(r, run)).state).toBe('superseded')
  expect(r.commands('mac', 'inbound')).toEqual([])
})
