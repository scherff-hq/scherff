import { afterEach, expect, test } from 'bun:test'
import type { Notification } from '@scherff/client/schemas'
import { createPushDispatcher } from '../src/server/push/dispatcher'
import type { PushMessage, SendResult } from '../src/server/push/fcm'
import { createPushTokens } from '../src/server/push/tokens'
import { cleanRigs, fakeCore, ulid } from '@scherff/sdk/testing'

afterEach(cleanRigs)

const PHONE = 'a'.repeat(64)
const TABLET = 'b'.repeat(64)
const PHONE_TOKEN = 'phone-token-'.repeat(3)
const TABLET_TOKEN = 'tablet-token-'.repeat(3)

function note(n: number, conversation: number, extra: Partial<Notification> = {}): Notification {
  return {
    id: ulid(n),
    kind: 'reply',
    conversationId: ulid(conversation),
    folderId: null,
    messageId: ulid(n),
    title: `Chat ${String(conversation)}`,
    preview: `Preview ${String(n)}`,
    createdAt: n,
    ...extra,
  }
}

async function rig(options: { active?: boolean; enabled?: boolean; results?: Record<string, SendResult>; gate?: Promise<void> } = {}) {
  const core = fakeCore()
  const tokens = createPushTokens(core.ctx.kv)
  await tokens.register(PHONE, PHONE_TOKEN)
  await tokens.register(TABLET, TABLET_TOKEN)
  const sent: { token: string; message: PushMessage }[] = []
  const state = { active: options.active ?? false, enabled: options.enabled ?? true, notes: [] as Notification[], devices: [PHONE, TABLET], wanted: true }
  const timers: { run: () => void; ms: number; live: boolean }[] = []
  const dispatcher = createPushDispatcher({
    ctx: core.ctx,
    tokens,
    sender: {
      send: async (token, message) => {
        sent.push({ token, message })
        await options.gate
        return options.results?.[token] ?? 'sent'
      },
    },
    delayMs: 8000,
    active: () => state.active,
    enabled: () => Promise.resolve(state.enabled),
    list: () => Promise.resolve(state.notes),
    devices: () => Promise.resolve(state.devices),
    current: () => Promise.resolve(state.wanted),
    titleMax: 20,
    previewMax: 30,
    schedule: (run, ms) => {
      const timer = { run, ms, live: true }
      timers.push(timer)
      return () => {
        timer.live = false
      }
    },
  })
  await dispatcher.start()
  const fire = async (): Promise<void> => {
    for (const timer of timers) if (timer.live) timer.run()
    await Bun.sleep(20)
  }
  return { core, tokens, sent, state, timers, dispatcher, fire }
}

test('a notification is held for the delay and then sent to every registered token with the name, preview and unread total', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1), note(11, 2)]
  r.dispatcher.notified(note(10, 1))
  expect(r.timers.map((timer) => timer.ms)).toEqual([8000])
  expect(r.sent).toEqual([])
  await r.fire()
  expect(r.sent.map((item) => item.token).sort()).toEqual([PHONE_TOKEN, TABLET_TOKEN].sort())
  expect(r.sent[0]?.message).toEqual({
    priority: 'high',
    data: {
      type: 'message',
      kind: 'reply',
      conversationId: ulid(1),
      messageId: ulid(10),
      title: 'Chat 1',
      preview: 'Preview 10',
      totalUnread: '2',
    },
  })
})

test('nothing is sent when the message was read during the delay', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1)]
  r.dispatcher.notified(note(10, 1))
  r.core.readState = [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 0 }]
  await r.fire()
  expect(r.sent).toEqual([])
})

test('nothing is sent while a client is visible or when the notifications switch is off', async () => {
  const active = await rig({ active: true })
  active.state.notes = [note(10, 1)]
  active.dispatcher.notified(note(10, 1))
  await active.fire()
  expect(active.sent).toEqual([])
  const off = await rig({ enabled: false })
  off.state.notes = [note(10, 1)]
  off.dispatcher.notified(note(10, 1))
  await off.fire()
  expect(off.sent).toEqual([])
})

test('an urgent control card is sent with its kind', async () => {
  const r = await rig()
  const card = note(12, 3, { kind: 'control_urgent', folderId: null })
  r.state.notes = [card]
  r.dispatcher.notified(card)
  await r.fire()
  expect(r.sent[0]?.message.data.kind).toBe('control_urgent')
})

test('a token the service rejects is forgotten', async () => {
  const r = await rig({ results: { [TABLET_TOKEN]: 'invalid' } })
  r.state.notes = [note(10, 1)]
  r.dispatcher.notified(note(10, 1))
  await r.fire()
  expect((await r.tokens.list()).map((entry) => entry.deviceId)).toEqual([PHONE])
})

test('reading a conversation that was pushed sends a clear with the new total, and reading one that was not sends nothing', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1), note(11, 2)]
  r.dispatcher.notified(note(10, 1))
  await r.fire()
  r.sent.length = 0
  r.state.notes = [note(11, 2)]
  r.core.readState = [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 0 }]
  r.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10) })
  await Bun.sleep(30)
  expect(r.sent.map((item) => item.message.data)).toEqual([
    { type: 'clear', conversationId: ulid(1), totalUnread: '1' },
    { type: 'clear', conversationId: ulid(1), totalUnread: '1' },
  ])
  expect(r.sent.map((item) => item.message.priority)).toEqual(['normal', 'normal'])
  r.sent.length = 0
  r.core.emit({ type: 'conversation.read', conversationId: ulid(2), messageId: ulid(11) })
  await Bun.sleep(30)
  expect(r.sent).toEqual([])
})

test('reading a conversation cancels its waiting pushes', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1)]
  r.dispatcher.notified(note(10, 1))
  r.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10) })
  await Bun.sleep(30)
  expect(r.timers.every((timer) => !timer.live)).toBe(true)
})

test('successive reads cancel the waiting pushes of every conversation they name', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1), note(11, 2), note(12, 3)]
  r.dispatcher.notified(note(10, 1))
  r.dispatcher.notified(note(11, 2))
  r.dispatcher.notified(note(12, 3))
  r.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10) })
  r.core.emit({ type: 'conversation.read', conversationId: ulid(2), messageId: ulid(11) })
  await Bun.sleep(30)
  expect(r.timers.map((timer) => timer.live)).toEqual([false, false, true])
})

test('stopping cancels waiting pushes', async () => {
  const r = await rig()
  r.dispatcher.notified(note(10, 1))
  r.dispatcher.stop()
  expect(r.timers.every((timer) => !timer.live)).toBe(true)
})

test('tokens of devices that are no longer paired are dropped and never sent to', async () => {
  const r = await rig()
  r.state.devices = [PHONE]
  r.state.notes = [note(10, 1)]
  r.dispatcher.notified(note(10, 1))
  await r.fire()
  expect(r.sent.map((item) => item.token)).toEqual([PHONE_TOKEN])
  expect((await r.tokens.list()).map((entry) => entry.deviceId)).toEqual([PHONE])
})

test('a long title and preview are cut to the configured length', async () => {
  const r = await rig()
  const long = note(10, 1, { title: 'T'.repeat(50), preview: 'P'.repeat(50) })
  r.state.notes = [long]
  r.dispatcher.notified(long)
  await r.fire()
  expect(r.sent[0]?.message.data.title).toBe(`${'T'.repeat(19)}\u2026`)
  expect(r.sent[0]?.message.data.preview).toBe(`${'P'.repeat(29)}\u2026`)
})

test('a read that lands while the push is still being sent clears it afterwards', async () => {
  let open = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const r = await rig({ gate })
  r.state.notes = [note(10, 1)]
  r.dispatcher.notified(note(10, 1))
  await r.fire()
  expect(r.sent.map((item) => item.message.data.type)).toEqual(['message', 'message'])
  r.state.notes = []
  r.core.readState = [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 0 }]
  r.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10) })
  await Bun.sleep(30)
  expect(r.sent).toHaveLength(2)
  open()
  await Bun.sleep(30)
  expect(r.sent.map((item) => item.message.data.type)).toEqual(['message', 'message', 'clear', 'clear'])
})

test('reading an older message leaves the notification of a newer unread one in place', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1), note(11, 1)]
  r.dispatcher.notified(note(11, 1))
  await r.fire()
  r.sent.length = 0
  r.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10) })
  await Bun.sleep(30)
  expect(r.sent).toEqual([])
  r.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(11) })
  await Bun.sleep(30)
  expect(r.sent.map((item) => item.message.data.type)).toEqual(['clear', 'clear'])
})

test('a message that was muted or deleted during the delay is not sent', async () => {
  const r = await rig()
  r.state.notes = [note(10, 1)]
  r.state.wanted = false
  r.dispatcher.notified(note(10, 1))
  await r.fire()
  expect(r.sent).toEqual([])
})

test('stopping before the start finished leaves no subscription behind', async () => {
  const core = fakeCore()
  const gate = Promise.withResolvers<number>()
  let subscribed = 0
  const ctx = {
    ...core.ctx,
    lastSeq: () => gate.promise,
    subscribe: (...args: Parameters<typeof core.ctx.subscribe>) => {
      subscribed += 1
      return core.ctx.subscribe(...args)
    },
  }
  const dispatcher = createPushDispatcher({
    ctx,
    tokens: createPushTokens(core.ctx.kv),
    sender: { send: () => Promise.resolve('sent') },
    delayMs: 1,
    active: () => false,
    enabled: () => Promise.resolve(true),
    list: () => Promise.resolve([]),
    devices: () => Promise.resolve([]),
    current: () => Promise.resolve(true),
    titleMax: 10,
    previewMax: 10,
  })
  const starting = dispatcher.start()
  dispatcher.stop()
  gate.resolve(0)
  await starting
  expect(subscribed).toBe(0)
})
