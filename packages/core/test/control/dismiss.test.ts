import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { controlRig, live } from './support'

const dismiss = (messageId: string) => ({ type: 'message.dismiss', messageId }) as const

eachStore('a message that carries its own dismiss button can be dismissed once', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: 'cafe0001' })] })
  const conversationId = r.conversation('t1@mac')
  const created = await r.records.createMessage({ conversationId, author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'continue_pick' }] })
  const withButton = await r.records.updateMessage(created.id, { actions: [[r.records.button(dismiss(created.id), { code: 'button_cancel' })]] })
  expect(withButton?.actions).toHaveLength(1)
  expect(await r.act(dismiss(created.id))).toEqual({ ok: true })
  expect((await r.store.messages.get(created.id))?.deletedAt).toBeDefined()
  expect(await r.act(dismiss(created.id))).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('a message without a dismiss button of its own cannot be deleted through the action', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: 'cafe0001' })] })
  const conversationId = r.conversation('t1@mac')
  const system = await r.records.createMessage({ conversationId, author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'continue_pick' }] })
  const user = await r.records.createMessage({
    conversationId,
    author: { kind: 'user' },
    blocks: [{ type: 'markdown', text: 'hello' }],
    actions: [[r.records.button(dismiss('01ARZ3NDEKTSV4RRFFQ69G5FAV'), { code: 'button_cancel' })]],
  })
  expect(await r.act(dismiss(system.id))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(dismiss(user.id))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(dismiss('01ARZ3NDEKTSV4RRFFQ69G5FAV'))).toEqual({ ok: false, code: 'action_stale' })
  expect((await r.store.messages.get(system.id))?.deletedAt).toBeUndefined()
  expect((await r.store.messages.get(user.id))?.deletedAt).toBeUndefined()
})
