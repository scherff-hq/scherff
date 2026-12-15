import { expect } from 'bun:test'
import { createBackend } from '../src/backend'
import type { ActionHandlers } from '../src/input/common'
import { rig } from './support/helpers'
import { eachStore } from './support/stores'

const CLOSE = { type: 'session.close' as const, confirm: false }

async function setup(env: Parameters<typeof rig>[0]) {
  const r = await rig(env)
  const conversation = await r.records.openConversation({ kind: 'control', title: 'c' })
  const performed: unknown[] = []
  const handlers: ActionHandlers = {
    'session.close': (a) => {
      performed.push(a)
      return Promise.resolve({ ok: true })
    },
  }
  const backend = createBackend({ store: r.store, input: {} as never, control: {} as never, actions: [handlers] })
  const button = r.records.button({ ...CLOSE, conversationId: conversation.id }, { code: 'button_stop' })
  const message = await r.records.createMessage({
    conversationId: conversation.id,
    author: { kind: 'system' },
    blocks: [{ type: 'notice', code: 'done' }],
    actions: [[button]],
  })
  return { r, backend, button, message, performed }
}

eachStore('a stored button runs its action and a button of a deleted message is stale', async (env) => {
  const { r, backend, button, message, performed } = await setup(env)
  expect(await backend.send({ type: 'invokeAction', actionId: button.id }, 'web')).toEqual({ ok: true })
  expect(performed).toHaveLength(1)
  await r.records.deleteMessage(message.id)
  expect(await backend.send({ type: 'invokeAction', actionId: button.id }, 'web')).toEqual({ ok: false, code: 'action_stale' })
  expect(performed).toHaveLength(1)
})

eachStore('a malformed intent is refused instead of reaching a handler', async (env) => {
  const { backend, performed } = await setup(env)
  const refused = await backend.send({ type: 'perform', action: { type: 'session.close', conversationId: 'nope' } } as never, 'web')
  expect(refused).toMatchObject({ ok: false, code: 'invalid_command' })
  expect(await backend.send({ type: 'bogus' } as never, 'web')).toMatchObject({ ok: false, code: 'invalid_command' })
  expect(performed).toEqual([])
})

eachStore('two action maps that handle the same action type are refused at assembly', async (env) => {
  const r = await rig(env)
  const handler: ActionHandlers = { 'session.close': () => Promise.resolve({ ok: true }) }
  expect(() => createBackend({ store: r.store, input: {} as never, control: {} as never, actions: [handler, { ...handler }] })).toThrow('session.close')
})

eachStore('the backend hands the calling adapter id to the input as the origin', async (env) => {
  const r = await rig(env)
  const seen: string[] = []
  const input = {
    intents: {
      userMessage: (_intent: unknown, origin: string) => {
        seen.push(`message:${origin}`)
        return Promise.resolve({ ok: true, messageId: 'm1' })
      },
      uploadFile: (_intent: unknown, origin: string) => {
        seen.push(`file:${origin}`)
        return Promise.resolve({ ok: true })
      },
    },
  }
  const backend = createBackend({ store: r.store, input: input as never, control: {} as never, actions: [] })
  const id = '01JZZZZZZZZZZZZZZZZZZZZZZZ'
  expect(await backend.send({ type: 'userMessage', conversationId: id, text: 'x' }, 'telegram')).toEqual({ ok: true, messageId: 'm1' })
  await backend.send({ type: 'uploadFile', conversationId: id, name: 'a', bytes: new Uint8Array(), image: false }, 'web')
  expect(seen).toEqual(['message:telegram', 'file:web'])
})
