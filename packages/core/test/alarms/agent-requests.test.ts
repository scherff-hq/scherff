import { expect } from 'bun:test'
import type { AlarmOp, AlarmReply } from '@scherff/protocol'
import { live } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, attached } from './support'
import type { AlarmRig } from './support'

const replies = (r: AlarmRig, machine: string): AlarmReply[] =>
  (r.agents[machine]?.received ?? []).filter((m): m is AlarmReply => (m as { type: string }).type === 'alarmReply')

async function ready(env: Parameters<typeof alarmRig>[0]) {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  await r.up('srv', {})
  await attached(r)
  return r
}

async function ask(r: AlarmRig, requestId: string, op: AlarmOp, tag = 't1') {
  r.agents.mac?.send({ type: 'alarmRequest', requestId, tag, op } as never)
  await until(() => replies(r, 'mac').some((m) => m.requestId === requestId))
  const reply = replies(r, 'mac').find((m) => m.requestId === requestId)
  if (reply === undefined) throw new Error('no reply')
  return reply
}

const create = (extra: Partial<Extract<AlarmOp, { kind: 'create' }>> = {}): AlarmOp => ({
  kind: 'create',
  when: { in: '30m' },
  prompt: 'check the build',
  ...extra,
})

eachStore('the hub sends no alarm frame to an agent that never asked', async (env) => {
  const r = await ready(env)
  await r.store.alarms.insert(alarmOf(r, { title: 'x', target: { kind: 'session', machineId: 'mac', cwd: '/x', provider: 'claude' } }))
  expect(replies(r, 'mac')).toEqual([])
})

eachStore('create from a session replies created with nextRunLocal', async (env) => {
  const r = await ready(env)
  const reply = await ask(r, 'a1', create())
  expect(reply).toMatchObject({ ok: true, data: { kind: 'created', alarm: { title: 'check the build', state: 'active' } } })
  if (reply.ok && reply.data.kind === 'created') expect(reply.data.alarm.nextRunLocal).toContain('UTC')
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('list returns only the chain alarms', async (env) => {
  const r = await ready(env)
  await ask(r, 'a1', create())
  await r.store.alarms.insert(alarmOf(r, { title: 'foreign', target: { kind: 'session', machineId: 'srv', cwd: '/x', provider: 'claude' } }))
  const reply = await ask(r, 'a2', { kind: 'list' })
  expect(reply.ok && reply.data.kind === 'list' ? reply.data.alarms.map((a) => a.title) : []).toEqual(['check the build'])
})

eachStore('cancel takes a unique prefix', async (env) => {
  const r = await ready(env)
  const made = await ask(r, 'a1', create())
  const id = made.ok && made.data.kind === 'created' ? made.data.alarm.id : ''
  const reply = await ask(r, 'a2', { kind: 'cancel', id: id.slice(0, 12) })
  expect(reply).toMatchObject({ ok: true, data: { kind: 'done', alarm: { id, state: 'cancelled' } } })
})

eachStore('unknown tag replies alarm_session_not_live', async (env) => {
  const r = await ready(env)
  const reply = await ask(r, 'a1', create(), 'nope')
  expect(reply).toMatchObject({ ok: false, error: { code: 'alarm_session_not_live' } })
})

eachStore('a refusal carries code and English detail', async (env) => {
  const r = await ready(env)
  const reply = await ask(r, 'a1', { kind: 'cancel', id: 'zzzz' })
  expect(reply).toMatchObject({ ok: false, error: { code: 'alarm_unknown' } })
  if (!reply.ok) expect(reply.error.detail?.length).toBeGreaterThan(0)
})

eachStore('new_session on another machine is allowed', async (env) => {
  const r = await ready(env)
  const reply = await ask(r, 'a1', create({ target: { kind: 'new', machineId: 'srv', cwd: '/s/x' } }))
  expect(reply.ok).toBe(true)
  const [alarm] = await r.store.alarms.list()
  expect(alarm?.target).toMatchObject({ kind: 'session', machineId: 'srv', cwd: '/s/x' })
})
