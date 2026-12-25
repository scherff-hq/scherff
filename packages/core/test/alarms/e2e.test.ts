import { expect } from 'bun:test'
import { live } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { alarmRig, noticesOf } from './support'

const HOUR = 3_600_000

eachStore('an hourly alarm fires, queues while the machine is down, coalesces and delivers on return', async (env) => {
  const r = await alarmRig(env, { config: { timezone: 'Europe/Istanbul' } })
  await r.up('mac', { sessions: [live('t1')] })
  const conversationId = r.conversation('t1@mac')
  const say = (text: string) => r.input.intents.userMessage({ type: 'userMessage', conversationId, text }, 'web')

  expect(await say('/alarm every hour report')).toMatchObject({ ok: true })
  expect((await r.all('t1@mac')).some((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'alarm_created'))).toBe(true)
  const [alarm] = await r.store.alarms.list()
  if (alarm === undefined) throw new Error('no alarm')
  expect(alarm).toMatchObject({ status: 'active', schedule: { kind: 'cron', timezone: 'Europe/Istanbul' } })

  r.clock.advance((alarm.nextRunAt ?? 0) - r.clock.now())
  await r.alarms.scheduler.tick()
  expect(r.commands('mac', 'inbound').map((c) => c.args.text)).toEqual([expect.stringContaining('report')])
  expect(r.commands('mac', 'inbound')[0]?.args.text).toMatch(/^\[Alarm .*\]\nreport$/)
  const fired = await noticesOf(r, 'alarm_fired')
  expect(fired).toHaveLength(1)
  expect(fired[0]?.notify).toBe(true)

  await r.down('mac')
  r.clock.advance(HOUR)
  await r.alarms.scheduler.tick()
  const waiting = await r.store.alarms.latestRun(alarm.id)
  expect(waiting?.state).toBe('waiting')
  expect(await noticesOf(r, 'alarm_queued')).toHaveLength(1)

  r.clock.advance(HOUR)
  await r.alarms.scheduler.tick()
  const runs = await r.store.alarms.runs(alarm.id)
  expect(runs.find((x) => x.id === waiting?.id)?.state).toBe('superseded')
  const newest = await r.store.alarms.latestRun(alarm.id)
  expect(newest).toMatchObject({ state: 'waiting', skipped: 1 })

  await r.up('mac', { sessions: [live('t1')] })
  await r.alarms.settled()
  await r.alarms.dispatcher.recheck()
  await until(async () => (await r.store.alarms.latestRun(alarm.id))?.state === 'delivered')
  const texts = r.commands('mac', 'inbound').map((c) => String(c.args.text))
  expect(texts).toHaveLength(1)
  expect(texts[0]).toMatch(/, 1 earlier runs skipped\]\nreport$/)

  await r.control.settled()
  const state = (await r.dashboards()).at(-1)?.state
  expect(state?.alarms.find((a) => a.id === alarm.id)?.lastRun?.state).toBe('delivered')

  expect(await r.alarms.actions['alarm.settings']?.({ type: 'alarm.settings', patch: { maxActive: 1, maxActivePerSession: 1 } })).toEqual({ ok: true })
  await say('/alarm in 30m x')
  expect(await r.store.alarms.list()).toHaveLength(1)
  const reply = (await r.all('t1@mac')).at(-1)
  expect(reply?.blocks).toEqual([expect.objectContaining({ type: 'notice', code: 'alarm_limit_reached' })])
})
