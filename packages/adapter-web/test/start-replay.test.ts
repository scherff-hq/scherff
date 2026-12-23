import { afterEach, expect, test } from 'bun:test'
import { createClientState } from '../src/server/api/client-state'
import { createSocketHub, RING_MAX } from '../src/server/api/socket'
import type { HubSocket } from '../src/server/api/socket'
import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'

afterEach(cleanRigs)

const PAST = 50
const LAST = RING_MAX + PAST

type Core = ReturnType<typeof fakeCore>

function watched(core: Core): { since: number[]; handled: () => number } {
  const since: number[] = []
  let handled = 0
  const subscribe = core.ctx.subscribe.bind(core.ctx)
  core.ctx.subscribe = (from, handler) => {
    since.push(from)
    return subscribe(from, (event) => {
      handled++
      return handler(event)
    })
  }
  return { since, handled: () => handled }
}

function withHistory(): Core {
  const core = fakeCore()
  for (let i = 1; i <= LAST; i++) core.emit({ type: 'message.created', message: message(i, ulid(1)) })
  return core
}

function socketSince(since: number): { socket: HubSocket; types: () => string[]; seqs: () => number[] } {
  const events: { type: string; seq: number }[] = []
  const socket: HubSocket = {
    data: { sessionId: 's', kind: 'cookie', check: () => Promise.resolve(true), since, api: 2 },
    send: (text) => {
      events.push((JSON.parse(text) as { event: { type: string; seq: number } }).event)
      return 1
    },
    close: () => undefined,
    getBufferedAmount: () => 0,
  }
  return { socket, types: () => events.map((e) => e.type), seqs: () => events.map((e) => e.seq) }
}

const hubOf = (core: Core) => createSocketHub({ ctx: core.ctx, streams: { ownerOf: () => undefined, forget: () => undefined }, recheckMs: 60_000 })

test('the socket hub replays only the events it can keep', async () => {
  const core = withHistory()
  const seen = watched(core)
  const hub = hubOf(core)
  hub.start()
  await Bun.sleep(10)
  expect(seen.handled()).toBe(RING_MAX)
  expect(hub.lastSeq()).toBe(LAST)
  hub.stop()
})

test('a socket that connects before the replay gets its missed events, or resync when it is too far behind', async () => {
  const core = withHistory()
  const hub = hubOf(core)
  const near = socketSince(LAST - 2)
  const far = socketSince(PAST - 1)
  hub.start()
  hub.attach(near.socket)
  hub.attach(far.socket)
  await Bun.sleep(10)
  expect(near.seqs()).toEqual([LAST - 1, LAST])
  expect(far.types()[0]).toBe('resync')
  hub.stop()
})

test('a socket hub stopped while it starts never subscribes', async () => {
  const core = withHistory()
  const seen = watched(core)
  const hub = hubOf(core)
  hub.start()
  hub.stop()
  await Bun.sleep(10)
  expect(seen.since).toEqual([])
})

test('the socket hub still delivers events when the last position cannot be read', async () => {
  const core = fakeCore()
  core.ctx.lastSeq = () => Promise.reject(new Error('down'))
  const hub = hubOf(core)
  hub.start()
  await Bun.sleep(10)
  core.emit({ type: 'message.created', message: message(1, ulid(1)) })
  expect(hub.lastSeq()).toBe(1)
  hub.stop()
})

test('placements continue after the last handled conversation and file one opened while the hub was down', async () => {
  const core = withHistory()
  const root = conversation(1, { title: 'Demo' })
  const next = conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })
  core.conversations.push(root)
  const seen = watched(core)
  const run = async (during: () => void): Promise<void> => {
    const state = createClientState(core.ctx, () => undefined, 1000)
    state.start()
    await Bun.sleep(20)
    during()
    await Bun.sleep(20)
    state.stop()
  }
  await run(() => {
    core.emit({ type: 'conversation.opened', conversation: root })
  })
  core.conversations.push(next)
  core.emit({ type: 'conversation.opened', conversation: next })
  await run(() => undefined)
  expect(Math.min(...seen.since)).toBe(LAST)
  const state = createClientState(core.ctx, () => undefined, 1000)
  expect((await state.folders()).placements.map((p) => p.conversationId).sort()).toEqual([ulid(1), ulid(2)])
})
