import { expect } from 'bun:test'
import { live } from '../control/support'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, fire } from './support'

eachStore('a failing alarms settings source does not stop the rest of the dashboard', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  await r.control.settled()
  await r.store.alarms.setLimitOverrides({ maxActivePerSession: r.config.maxActive + 1 })
  const state = await r.control.dashboard.state()
  expect(state.sessions).toHaveLength(1)
  expect(state.machines.map((m) => m.id)).toContain('mac')
  expect(state.alarmSettings).toBeUndefined()
  expect(r.logged).toHaveLength(1)
})

eachStore('building the alarm entries does not look up runs one alarm at a time', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  const conversationId = r.conversation('t1@mac')
  for (const title of ['a', 'b', 'c']) await fire(r, alarmOf(r, { title, target: { kind: 'conversation', conversationId } }))
  const repo = r.store.alarms
  let lookups = 0
  const original = repo.latestRun.bind(repo)
  repo.latestRun = (id) => {
    lookups += 1
    return original(id)
  }
  const state = await r.control.dashboard.state()
  expect(state.alarms.filter((a) => a.lastRun?.state === 'delivered')).toHaveLength(3)
  expect(lookups).toBe(0)
})
