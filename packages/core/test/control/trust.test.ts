import { expect } from 'bun:test'
import type { HubToAgent } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { controlRig } from './support'
import type { ControlRig } from './support'

const ask = (r: ControlRig, machine: string, requestId = 'r1', cwd = '/m/odd') => {
  r.agents[machine]?.send({ type: 'trustRequest', requestId, cwd })
}

const replies = (r: ControlRig, machine: string): HubToAgent[] =>
  (r.agents[machine]?.received ?? []).filter((m): m is HubToAgent => (m as { type: string }).type === 'trustReply')

const elsewhere = async (r: ControlRig, index: number): Promise<boolean> => {
  const block = (await question(r, index)).blocks[0]
  return block?.type === 'notice' && block.code === 'trust_elsewhere'
}

const question = async (r: ControlRig, index = 0) => {
  await until(async () => (await r.control_()).length > index)
  const message = (await r.control_())[index]
  if (message === undefined) throw new Error('no trust question')
  return message
}

eachStore('a trust request becomes a loud question with a yes and a no button', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  ask(r, 'mac')
  const message = await question(r)
  expect(message.blocks).toEqual([{ type: 'notice', code: 'trust_ask', params: { cwd: '/m/odd', machine: 'MacBook' } }])
  expect(message.notify).toBe(true)
  expect(message.actions[0]?.map((b) => [b.label, b.action.type, b.action.type === 'trust.answer' ? b.action.trust : undefined])).toEqual([
    [{ code: 'button_trust_yes' }, 'trust.answer', true],
    [{ code: 'button_trust_no' }, 'trust.answer', false],
  ])
})

eachStore('an answer is sent back with the request id of the agent and closes the buttons once', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  ask(r, 'mac', 'agent-req-7')
  const message = await question(r)
  const no = message.actions[0]?.[1]?.action
  if (no === undefined) throw new Error('no button')
  expect(await r.act(no)).toEqual({ ok: true })
  expect(replies(r, 'mac')).toEqual([{ type: 'trustReply', requestId: 'agent-req-7', trust: false }])
  await until(async () => {
    const block = (await r.control_())[0]?.blocks[0]
    return block?.type === 'notice' && block.code === 'refused'
  })
  const after = await question(r)
  expect(after.blocks).toEqual([{ type: 'notice', code: 'refused', params: { cwd: '/m/odd' } }])
  expect(after.actions).toEqual([])
  expect(await r.act(no)).toEqual({ ok: false, code: 'action_stale' })
  expect(replies(r, 'mac')).toHaveLength(1)
})

eachStore('an answer that lands before the question message is registered still closes the buttons', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const original = r.records.createMessage.bind(r.records)
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  r.records.createMessage = async (input) => {
    const message = await original(input)
    if (input.actions !== undefined && input.actions.length > 0) await gate
    return message
  }
  ask(r, 'mac')
  const no = (await question(r)).actions[0]?.[1]?.action
  if (no === undefined) throw new Error('no button')
  expect(await r.act(no)).toEqual({ ok: true })
  release()
  await until(async () => (await question(r)).actions.length === 0)
  expect((await question(r)).blocks).toEqual([{ type: 'notice', code: 'refused', params: { cwd: '/m/odd' } }])
})

eachStore('trusting says so', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  ask(r, 'mac')
  const yes = (await question(r)).actions[0]?.[0]?.action
  if (yes === undefined) throw new Error('no button')
  await r.act(yes)
  expect(replies(r, 'mac')).toEqual([{ type: 'trustReply', requestId: 'r1', trust: true }])
  await until(async () => (await question(r)).actions.length === 0)
  expect((await question(r)).blocks).toEqual([{ type: 'notice', code: 'trusted', params: { cwd: '/m/odd' } }])
})

eachStore('answering in the terminal closes the question and a later tap sends nothing', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  ask(r, 'mac')
  const yes = (await question(r)).actions[0]?.[0]?.action
  if (yes === undefined) throw new Error('no button')
  r.agents.mac?.send({ type: 'trustCancel', requestId: 'r1' })
  await until(() => elsewhere(r, 0))
  expect((await question(r)).actions).toEqual([])
  expect(await r.act(yes)).toEqual({ ok: false, code: 'action_stale' })
  expect(replies(r, 'mac')).toEqual([])
})

const byCwd = async (r: ControlRig, cwd: string) => {
  const find = async () =>
    (await r.control_()).find((m) => {
      const block = m.blocks[0]
      return block?.type === 'notice' && block.params?.cwd === cwd
    })
  await until(async () => (await find()) !== undefined)
  const message = await find()
  if (message === undefined) throw new Error(`no trust question for ${cwd}`)
  return message
}

const closedElsewhere = async (r: ControlRig, cwd: string): Promise<boolean> => {
  const block = (await byCwd(r, cwd)).blocks[0]
  return block?.type === 'notice' && block.code === 'trust_elsewhere'
}

eachStore('a machine that drops closes its open questions', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.up('srv')
  ask(r, 'mac')
  ask(r, 'srv', 'r2', '/s/odd')
  const first = await byCwd(r, '/m/odd')
  await byCwd(r, '/s/odd')
  const yes = first.actions[0]?.[0]?.action
  if (yes === undefined) throw new Error('no button')
  await r.down('mac')
  await until(() => closedElsewhere(r, '/m/odd'))
  expect(await r.act(yes)).toEqual({ ok: false, code: 'action_stale' })
  const other = (await byCwd(r, '/s/odd')).actions[0]?.[0]?.action
  if (other === undefined) throw new Error('the other machine lost its question')
  expect(await r.act(other)).toEqual({ ok: true })
  expect(replies(r, 'srv')).toEqual([{ type: 'trustReply', requestId: 'r2', trust: true }])
})

eachStore('the same request id on two machines never crosses', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.up('srv')
  ask(r, 'mac', 'same', '/m/a')
  ask(r, 'srv', 'same', '/s/b')
  const second = (await byCwd(r, '/s/b')).actions[0]?.[1]?.action
  if (second === undefined) throw new Error('no button')
  await byCwd(r, '/m/a')
  r.agents.mac?.send({ type: 'trustCancel', requestId: 'same' })
  await until(() => closedElsewhere(r, '/m/a'))
  expect((await byCwd(r, '/s/b')).actions).not.toEqual([])
  expect(await r.act(second)).toEqual({ ok: true })
  expect(replies(r, 'srv')).toEqual([{ type: 'trustReply', requestId: 'same', trust: false }])
  expect(replies(r, 'mac')).toEqual([])
  expect((await byCwd(r, '/s/b')).blocks[0]).toMatchObject({ code: 'refused' })
})

eachStore('an unknown question id is stale', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const action: Action = { type: 'trust.answer', requestId: '01HZZZZZZZZZZZZZZZZZZZZZZZ', trust: true }
  expect(await r.act(action)).toEqual({ ok: false, code: 'action_stale' })
})
