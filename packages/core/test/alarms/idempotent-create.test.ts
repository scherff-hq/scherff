import { expect } from 'bun:test'
import type { AlarmOp, AlarmReply } from '@scherff/protocol'
import { live } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { alarmRig, attached } from './support'
import type { AlarmRig } from './support'

const replies = (r: AlarmRig, machine: string): AlarmReply[] =>
  (r.agents[machine]?.received ?? []).filter((m): m is AlarmReply => (m as { type: string }).type === 'alarmReply')

async function ready(env: Parameters<typeof alarmRig>[0]) {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  await r.up('srv', { sessions: [live('t9')] })
  await attached(r)
  return r
}

function send(r: AlarmRig, machine: string, requestId: string, op: AlarmOp, tag = 't1'): void {
  r.agents[machine]?.send({ type: 'alarmRequest', requestId, tag, op } as never)
}

async function answers(r: AlarmRig, machine: string, requestId: string, count: number): Promise<AlarmReply[]> {
  await until(() => replies(r, machine).filter((m) => m.requestId === requestId).length >= count)
  return replies(r, machine).filter((m) => m.requestId === requestId)
}

const create: AlarmOp = { kind: 'create', when: { in: '30m' }, prompt: 'raise the price' }

eachStore('a replayed create request id returns the first alarm and creates no second one', async (env) => {
  const r = await ready(env)
  send(r, 'mac', 'a1', create)
  await answers(r, 'mac', 'a1', 1)
  r.clock.advance(5_000)
  send(r, 'mac', 'a1', create)
  const both = await answers(r, 'mac', 'a1', 2)
  expect(await r.store.alarms.list()).toHaveLength(1)
  expect(both.every((m) => m.ok)).toBe(true)
  const ids = both.map((m) => (m.ok && m.data.kind === 'created' ? m.data.alarm.id : undefined))
  expect(ids[0]).toBeDefined()
  expect(ids[1]).toBe(ids[0])
})

eachStore('a replay returns the first alarm even when its time has since passed', async (env) => {
  const r = await ready(env)
  const at = { kind: 'create', when: { in: '1m' }, prompt: 'raise the price' } satisfies AlarmOp
  send(r, 'mac', 'a1', at)
  await answers(r, 'mac', 'a1', 1)
  r.clock.advance(10 * 60_000)
  send(r, 'mac', 'a1', at)
  const both = await answers(r, 'mac', 'a1', 2)
  expect(both.every((m) => m.ok)).toBe(true)
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('the same request id sent at the same moment creates one alarm', async (env) => {
  const r = await ready(env)
  for (let i = 0; i < 5; i++) send(r, 'mac', 'a1', create)
  await answers(r, 'mac', 'a1', 5)
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('the same request id from another machine is a different request', async (env) => {
  const r = await ready(env)
  send(r, 'mac', 'a1', create)
  send(r, 'srv', 'a1', { ...create, prompt: 'lower the price' }, 't9')
  await answers(r, 'mac', 'a1', 1)
  await answers(r, 'srv', 'a1', 1)
  expect(await r.store.alarms.list()).toHaveLength(2)
})

eachStore('distinct request ids with different content create separate alarms', async (env) => {
  const r = await ready(env)
  send(r, 'mac', 'a1', create)
  send(r, 'mac', 'a2', { ...create, prompt: 'lower the price' })
  await answers(r, 'mac', 'a1', 1)
  await answers(r, 'mac', 'a2', 1)
  expect(await r.store.alarms.list()).toHaveLength(2)
})

eachStore('a phone resend of the same /alarm message after the memory of its key is gone creates one alarm', async (env) => {
  const r = await ready(env)
  const conversationId = r.conversation('t1@mac')
  const send = (clientKey: string) =>
    r.input.intents.userMessage({ type: 'userMessage', conversationId, text: '/alarm in 30m check the build', clientKey }, 'web')
  await send('web-1:k1')
  r.clock.advance(11 * 60_000)
  await send('web-1:k1')
  expect(await r.store.alarms.list()).toHaveLength(1)
  const [alarm] = await r.store.alarms.list()
  expect(alarm?.requestKey).toBeDefined()
})

eachStore('different client keys for the same /alarm text are separate requests that the content check still catches within ten minutes', async (env) => {
  const r = await ready(env)
  const conversationId = r.conversation('t1@mac')
  const send = (clientKey: string) =>
    r.input.intents.userMessage({ type: 'userMessage', conversationId, text: '/alarm in 30m check the build', clientKey }, 'web')
  await send('web-1:k1')
  r.clock.advance(5 * 60_000)
  await send('web-1:k2')
  expect(await r.store.alarms.list()).toHaveLength(1)
})
