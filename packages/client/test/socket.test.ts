import { expect, test } from 'bun:test'
import { createApiClient } from '../src/api-client'
import { socketFrameSchema } from '../src/api/schemas'
import { FRAME_KINDS, connectSocket } from '../src/socket'
import { applyBoot, createState, subscribe, unreadOf } from '../src/state'
import { bootPayload, conversation, fakeApi, fakeSockets, manualTimers, message, settle, ulid } from './support'

const c1 = conversation(1)
const c2 = conversation(2)

function rig(seq = 5) {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [c1, c2], seq }))
  const fake = fakeApi('/app/')
  const sockets = fakeSockets()
  const timers = manualTimers()
  const unauthorized: number[] = []
  const api = createApiClient({ fetch: fake.fetch, base: '/app/' })
  const link = connectSocket({
    state,
    api,
    base: '/app/',
    origin: 'wss://panel.test',
    factory: sockets.factory,
    schedule: timers.schedule,
    onUnauthorized: () => {
      unauthorized.push(1)
    },
  })
  return { state, fake, sockets, timers, link, unauthorized }
}

const created = (seq: number, n: number, conversationId: string) => ({
  kind: 'event' as const,
  event: { type: 'message.created' as const, seq, at: 1, message: message(n, conversationId) },
})

test('connects to ws with the last seen sequence', () => {
  const { sockets } = rig(5)
  expect(sockets.opened[0]?.url).toBe('wss://panel.test/app/ws?since=5&api=4')
})

test('reconnect dedupes: replayed events do not duplicate and unread counts once', async () => {
  const { sockets, state, timers } = rig()
  const first = sockets.opened[0]
  first?.open()
  first?.send(created(6, 9, c2.id))
  first?.drop()
  timers.fire()
  await settle()
  const second = sockets.opened[1]
  expect(second?.url).toBe('wss://panel.test/app/ws?since=6&api=4')
  second?.open()
  second?.send(created(6, 9, c2.id))
  second?.send(created(7, 10, c2.id))
  expect(state.messages.get(c2.id)?.map((m) => m.id)).toEqual([ulid(9), ulid(10)])
  expect(unreadOf(state, c2.id)).toBe(2)
})

test('the events missed while away arrive in one frame and are drawn once', () => {
  const { sockets, state } = rig()
  let drawn = 0
  subscribe(state, () => {
    drawn += 1
  })
  sockets.opened[0]?.send({ kind: 'events', events: [created(6, 9, c2.id).event, created(7, 10, c2.id).event, created(8, 11, c1.id).event] })
  expect(drawn).toBe(1)
  expect(state.seq).toBe(8)
  expect(state.messages.get(c2.id)?.map((m) => m.id)).toEqual([ulid(9), ulid(10)])
  expect(unreadOf(state, c2.id)).toBe(2)
})

test('missed events that arrive during a reload are applied after the snapshot', async () => {
  const { sockets, state, fake } = rig()
  fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [c1, c2], seq: 6 }) }))
  sockets.opened[0]?.open()
  sockets.opened[0]?.send({ kind: 'event', event: { type: 'resync', seq: 6, at: 1 } })
  sockets.opened[0]?.send({ kind: 'events', events: [created(6, 9, c2.id).event, created(7, 10, c2.id).event] })
  await settle()
  expect(state.seq).toBe(7)
  expect(state.messages.get(c2.id)?.map((m) => m.id)).toEqual([ulid(10)])
})

test('backoff doubles from one second to a thirty second cap and resets after an open', async () => {
  const { sockets, timers } = rig()
  for (let i = 0; i < 7; i += 1) {
    sockets.opened[i]?.drop()
    timers.fire()
    await settle()
  }
  expect(timers.delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
  sockets.opened[7]?.open()
  sockets.opened[7]?.drop()
  expect(timers.delays[7]).toBe(1000)
})

test('a resync frame reloads the snapshot and replaces the state', async () => {
  const { sockets, state, fake } = rig()
  fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [c1], seq: 50 }) }))
  sockets.opened[0]?.open()
  sockets.opened[0]?.send({ kind: 'event', event: { type: 'resync', seq: 6, at: 1 } })
  await settle()
  expect(state.conversations.size).toBe(1)
  expect(state.seq).toBe(50)
})

test('prefs and folders frames reach the state', () => {
  const { sockets, state } = rig()
  sockets.opened[0]?.send({ kind: 'prefs', prefs: { liveOnly: true, liveOnlyFolders: {}, pinned: [] } })
  expect(state.prefs.liveOnly).toBe(true)
})

test('close code 4401 stops reconnecting and reports unauthorized', () => {
  const { sockets, timers, unauthorized } = rig()
  sockets.opened[0]?.drop(4401)
  expect(unauthorized.length).toBe(1)
  expect(timers.delays).toEqual([])
  expect(sockets.opened.length).toBe(1)
})

test('after a refused upgrade the next reconnect first checks the session and stops on 401', async () => {
  const { sockets, timers, unauthorized, fake } = rig()
  fake.on('GET', 'prefs', () => ({ status: 401, body: { code: 'unauthorized' } }))
  sockets.opened[0]?.drop(1006)
  timers.fire()
  await settle()
  expect(fake.calls.map((c) => c.path)).toEqual(['prefs'])
  expect(unauthorized.length).toBe(1)
  expect(sockets.opened.length).toBe(1)
})

test('a 401 from something in front of the hub does not stop the reconnects', async () => {
  const { sockets, timers, unauthorized, fake } = rig()
  fake.on('GET', 'prefs', () => ({ status: 401, body: {} }))
  sockets.opened[0]?.drop(1006)
  timers.fire()
  await settle()
  expect(unauthorized.length).toBe(0)
  expect(sockets.opened.length).toBe(2)
})

test('after a drop with a valid session the reconnect goes ahead', async () => {
  const { sockets, timers, unauthorized, fake } = rig()
  fake.on('GET', 'prefs', () => ({ body: { liveOnly: false, liveOnlyFolders: {}, pinned: [] } }))
  sockets.opened[0]?.drop(1006)
  timers.fire()
  await settle()
  expect(unauthorized.length).toBe(0)
  expect(sockets.opened.length).toBe(2)
})

test('stop closes the socket and cancels the reconnect', () => {
  const { sockets, timers, link } = rig()
  sockets.opened[0]?.drop()
  link.stop()
  timers.fire()
  expect(sockets.opened.length).toBe(1)
  const other = rig()
  other.link.stop()
  expect(other.sockets.opened[0]?.closed).toBe(true)
})

test('malformed frames are ignored', () => {
  const { sockets, state } = rig()
  sockets.opened[0]?.handlers.message('not json')
  sockets.opened[0]?.handlers.message('{"kind":"nope"}')
  expect(state.conversations.size).toBe(2)
})

function silent(silenceMs: number) {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [c1], seq: 1 }))
  const fake = fakeApi('/app/')
  fake.on('GET', 'prefs', () => ({ body: {} }))
  const sockets = fakeSockets()
  const timers = manualTimers()
  const link = connectSocket({
    state,
    api: createApiClient({ fetch: fake.fetch, base: '/app/' }),
    base: '/app/',
    origin: 'wss://panel.test',
    factory: sockets.factory,
    schedule: timers.schedule,
    onUnauthorized: () => undefined,
    silenceMs,
  })
  return { state, sockets, timers, link }
}

test('poke drops the live socket and reconnects at once, ignoring the old socket closing later', async () => {
  const { sockets, link, state } = silent(30_000)
  const first = sockets.opened[0]
  first?.open()
  link.poke()
  await settle()
  expect(first?.closed).toBe(true)
  expect(sockets.opened.length).toBe(2)
  sockets.opened[1]?.open()
  first?.drop()
  expect(state.link).toBe('up')
  expect(sockets.opened.length).toBe(2)
})

test('two pokes in a row open a single new socket', async () => {
  const { sockets, link } = silent(30_000)
  sockets.opened[0]?.open()
  link.poke()
  link.poke()
  await settle()
  expect(sockets.opened.length).toBe(2)
})

test('a poke during a running reconnect check opens a single new socket', async () => {
  const { sockets, timers, link } = silent(30_000)
  sockets.opened[0]?.drop()
  timers.fire()
  link.poke()
  await settle()
  expect(sockets.opened.length).toBe(2)
})

test('a socket that stays silent past the given time is replaced after the backoff', async () => {
  const { sockets, timers } = silent(30_000)
  sockets.opened[0]?.open()
  expect(timers.delays).toEqual([30_000])
  timers.fire()
  expect(sockets.opened[0]?.closed).toBe(true)
  expect(timers.delays).toEqual([30_000, 1000])
  timers.fire()
  await settle()
  expect(sockets.opened.length).toBe(2)
})

test('a frame restarts the silence timer', () => {
  const { sockets, timers } = silent(30_000)
  const socket = sockets.opened[0]
  socket?.open()
  socket?.send({ kind: 'prefs', prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [] } })
  expect(timers.delays).toEqual([30_000, 30_000])
  timers.fire()
  expect(socket?.closed).toBe(false)
  timers.fire()
  expect(socket?.closed).toBe(true)
})

test('device and beat frames are tolerated and a beat counts as a received frame', () => {
  const { sockets, timers, state } = silent(30_000)
  const socket = sockets.opened[0]
  socket?.open()
  socket?.send({ kind: 'beat' })
  socket?.send({ kind: 'devices', devices: [] })
  expect(timers.delays).toEqual([30_000, 30_000, 30_000])
  expect(state.link).toBe('up')
  timers.fire()
  timers.fire()
  expect(socket?.closed).toBe(false)
  timers.fire()
  expect(socket?.closed).toBe(true)
})

test('a devices frame reaches the state and a beat leaves it alone', () => {
  const { sockets, state } = rig()
  const socket = sockets.opened[0]
  socket?.open()
  const record = { id: 'a'.repeat(64), name: 'Phone', platform: 'android' as const, appVersion: '1.0.0', createdAt: 1, lastSeen: 2 }
  socket?.send({ kind: 'beat' })
  expect(state.devices).toBeUndefined()
  socket?.send({ kind: 'devices', devices: [record] })
  expect(state.devices).toEqual([record])
})

const resync = (seq: number) => ({ kind: 'event' as const, event: { type: 'resync' as const, seq, at: 1 } })

test('an event that arrives while a resync reload fails does not move the sequence, so nothing is skipped', async () => {
  const { sockets, state, fake, timers } = rig(100)
  fake.on('GET', 'boot', () => ({ status: 502, body: {} }))
  const first = sockets.opened[0]
  first?.open()
  first?.send(resync(5000))
  first?.send(created(5001, 9, c2.id))
  await settle()
  expect(first?.closed).toBe(true)
  expect(state.seq).toBe(100)
  first?.drop()
  timers.fire()
  await settle()
  expect(sockets.opened[1]?.url).toBe('wss://panel.test/app/ws?since=100&api=4')
})

test('a message that arrives during the reload survives the snapshot and one the snapshot holds is not counted twice', async () => {
  const { sockets, state, fake } = rig()
  fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [c1, c2], seq: 50 }) }))
  const held = fake.hold('GET', 'boot')
  sockets.opened[0]?.open()
  sockets.opened[0]?.send(resync(49))
  sockets.opened[0]?.send(created(50, 8, c2.id))
  sockets.opened[0]?.send(created(51, 9, c2.id))
  held.release()
  await settle()
  expect(unreadOf(state, c2.id)).toBe(1)
  expect(state.messages.get(c2.id)?.map((item) => item.id)).toEqual([ulid(9)])
  expect(state.seq).toBe(51)
})

test('a snapshot that comes back after the socket was replaced is ignored', async () => {
  const { sockets, state, fake, link } = rig()
  fake.on('GET', 'boot', () => ({ body: bootPayload({ seq: 50 }) }))
  fake.on('GET', 'prefs', () => ({ body: {} }))
  const held = fake.hold('GET', 'boot')
  sockets.opened[0]?.open()
  sockets.opened[0]?.send(resync(49))
  link.poke()
  await settle()
  sockets.opened[1]?.open()
  sockets.opened[1]?.send(created(60, 9, c2.id))
  held.release()
  await settle()
  expect(state.conversations.size).toBe(2)
  expect(unreadOf(state, c2.id)).toBe(1)
})

test('a reconnect reloads folders and placements because the socket does not replay those frames', async () => {
  const { sockets, state, fake, timers } = rig()
  const folder = { id: 'f1', name: 'Work', parentId: null }
  const placement = { conversationId: c2.id, folderId: 'f1', order: 0 }
  fake.on('GET', 'folders', () => ({ body: { folders: [folder], placements: [placement] } }))
  fake.on('GET', 'prefs', () => ({ body: { liveOnly: true, liveOnlyFolders: {}, pinned: [] } }))
  sockets.opened[0]?.open()
  sockets.opened[0]?.drop()
  timers.fire()
  await settle()
  sockets.opened[1]?.open()
  await settle()
  expect(state.folders).toEqual([folder])
  expect(state.placements).toEqual([placement])
  expect(state.prefs.liveOnly).toBe(true)
})

test('a notification frame reaches the state', () => {
  const { sockets, state } = rig()
  const socket = sockets.opened[0]
  socket?.open()
  const notification = {
    id: ulid(9),
    kind: 'control_urgent' as const,
    conversationId: c2.id,
    folderId: null,
    messageId: ulid(9),
    title: 'Santral',
    preview: 'Job finished',
    createdAt: 1,
  }
  socket?.send({ kind: 'notification', notification })
  expect(state.notifications).toEqual([notification])
})

test('the accepted frame kinds are the schema kinds except the dropped heartbeat', () => {
  const schemaKinds = socketFrameSchema.options.map((option) => option.shape.kind.value)
  expect(schemaKinds).toContain('beat')
  expect([...FRAME_KINDS].sort()).toEqual(schemaKinds.filter((kind) => kind !== 'beat').sort())
})

test('a dashboard change held during a resync reload is applied only when it is newer than the reload', async () => {
  const { state, fake, sockets } = rig(5)
  const board = bootPayload().dashboard
  fake.on('GET', 'boot', () => ({ body: bootPayload({ dashboard: { ...board, alarms: [], jobs: [], mode: 'away' }, seq: 20 }) }))
  sockets.opened[0]?.open()
  sockets.opened[0]?.send(resync(9))
  sockets.opened[0]?.send({ kind: 'dashboard', seq: 19, patch: { set: { mode: 'desk' }, unset: [], lists: {} } })
  sockets.opened[0]?.send({ kind: 'dashboard', seq: 21, patch: { set: { mirror: 'full' }, unset: [], lists: {} } })
  await settle()
  expect(state.dashboard).toMatchObject({ mode: 'away', mirror: 'full' })
  expect(state.seq).toBe(21)
})
