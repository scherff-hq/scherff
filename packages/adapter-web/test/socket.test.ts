import { afterEach, expect, test } from 'bun:test'
import { socketFrameSchema } from '@scherff/client/schemas'
import type { SocketFrame } from '@scherff/client/schemas'
import { createSocketHub } from '../src/server/api/socket'
import type { HubSocket } from '../src/server/api/socket'
import { setPassword } from '../src/server/auth/password'
import { ORIGIN, openSocket, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up(prepare: (core: ReturnType<typeof fakeCore>) => void = () => undefined, tuning: { recheckMs?: number } = {}) {
  const core = fakeCore()
  prepare(core)
  const site = await startSite(core, {}, tuning)
  sites.push(site)
  await settle(core)
  await Bun.sleep(20)
  return { core, site, cookie: await signedIn(site.base, core.rigged) }
}

function eventTypes(frames: unknown[]): string[] {
  return frames.map((frame) => {
    const parsed = socketFrameSchema.parse(frame)
    return parsed.kind === 'event' ? parsed.event.type : parsed.kind
  })
}

test('the socket receives core events as sequenced frames', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie)
  core.emit({ type: 'conversation.opened', conversation: conversation(1) })
  core.emit({ type: 'message.created', message: message(5, ulid(1)) })
  await client.waitFor(2)
  expect(eventTypes(client.frames)).toEqual(['conversation.opened', 'message.created'])
  expect(client.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([1, 2])
})

test('the socket forwards a reopened conversation and the schema accepts the frame', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie)
  core.emit({ type: 'conversation.reopened', conversation: conversation(1, { kind: 'plugin', plugin: 'alpha' }) })
  await client.waitFor(1)
  expect(eventTypes(client.frames)).toEqual(['conversation.reopened'])
})

test('catch up by seq: a socket with since gets the missed events in order, a socket without gets none', async () => {
  const { core, site, cookie } = await up((c) => {
    for (let i = 1; i <= 5; i++) c.emit({ type: 'message.created', message: message(10 + i, ulid(1)) })
  })
  const caught = await openSocket(site, cookie, '?since=2')
  await caught.waitFor(3)
  expect(caught.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([3, 4, 5])
  const fresh = await openSocket(site, cookie)
  core.emit({ type: 'message.created', message: message(30, ulid(1)) })
  await fresh.waitFor(1)
  await caught.waitFor(4)
  expect(fresh.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([6])
  expect(caught.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([3, 4, 5, 6])
  const current = await openSocket(site, cookie, '?since=6')
  await Bun.sleep(30)
  expect(current.frames).toEqual([])
})

test('catch up sends only the newest dashboard and the newest edit of a message', async () => {
  const { core, site, cookie } = await up((c) => {
    c.emit({ type: 'message.created', message: message(11, ulid(1)) })
    for (let i = 0; i < 50; i++) c.emit({ type: 'dashboard.updated', state: c.dashboard })
    c.emit({ type: 'message.updated', message: message(11, ulid(1)) })
    c.emit({ type: 'message.updated', message: message(11, ulid(1)) })
    c.emit({ type: 'message.updated', message: message(12, ulid(1)) })
  })
  const caught = await openSocket(site, cookie, '?since=0&api=2')
  await caught.waitFor(4)
  await Bun.sleep(30)
  expect(caught.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([1, 51, 53, 54])
  core.emit({ type: 'dashboard.updated', state: core.dashboard })
  await caught.waitFor(5)
  expect(eventTypes(caught.frames).at(-1)).toBe('dashboard.updated')
})

test('many dashboards never push the other events out of catch up', async () => {
  const { core, site, cookie } = await up()
  core.emit({ type: 'message.created', message: message(11, ulid(1)) })
  core.emit({ type: 'message.created', message: message(12, ulid(1)) })
  for (let i = 0; i < 2100; i++) core.emit({ type: 'dashboard.updated', state: core.dashboard })
  await settle(core)
  await Bun.sleep(50)
  const caught = await openSocket(site, cookie, '?since=1&api=2')
  await caught.waitFor(2)
  expect(caught.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([2, 2102])
})

test('a gap left by dropped dashboards is caught up without a resync', async () => {
  const { site, cookie } = await up((c) => {
    for (let i = 1; i <= 6; i++) c.emit({ type: 'message.created', message: message(10 + i, ulid(1)) })
    c.log = c.log.filter((event) => event.seq > 4)
  })
  const caught = await openSocket(site, cookie, '?since=2&api=2')
  await caught.waitFor(2)
  expect(caught.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([5, 6])
})

test('a client that understands it gets everything it missed in one frame', async () => {
  const { core, site, cookie } = await up((c) => {
    for (let i = 1; i <= 5; i++) c.emit({ type: 'message.created', message: message(10 + i, ulid(1)) })
  })
  const caught = await openSocket(site, cookie, '?since=2&api=3')
  await caught.waitFor(1)
  await Bun.sleep(30)
  expect(caught.frames).toHaveLength(1)
  const frame = socketFrameSchema.parse(caught.frames[0])
  expect(frame.kind === 'events' ? frame.events.map((event) => event.seq) : undefined).toEqual([3, 4, 5])
  core.emit({ type: 'message.created', message: message(30, ulid(1)) })
  await caught.waitFor(2)
  expect(eventTypes(caught.frames.slice(1))).toEqual(['message.created'])
})

test('large frames are compressed on the wire and small ones are not', () => {
  const core = fakeCore()
  const hub = createSocketHub({ ctx: core.ctx, streams: { ownerOf: () => undefined, forget: () => undefined }, recheckMs: 60_000 })
  const socket = fakeSocket()
  hub.attach(socket)
  hub.push({ kind: 'prefs', prefs: { liveOnly: true, liveOnlyFolders: {}, pinned: [] } })
  hub.push({ kind: 'prefs', prefs: { liveOnly: true, liveOnlyFolders: {}, pinned: Array.from({ length: 200 }, (_, i) => ulid(i)) } })
  expect(socket.compressed).toEqual([false, true])
})

test('catch up by seq: a since older than anything kept yields resync first', async () => {
  const { site, cookie } = await up((c) => {
    for (let i = 1; i <= 6; i++) c.emit({ type: 'message.created', message: message(10 + i, ulid(1)) })
    c.floor = 4
    c.log = c.log.filter((event) => event.seq > 4)
  })
  const client = await openSocket(site, cookie, '?since=1')
  await client.waitFor(1)
  await Bun.sleep(30)
  expect(eventTypes(client.frames)).toEqual(['resync'])
  const inside = await openSocket(site, cookie, '?since=4')
  await inside.waitFor(2)
  expect(inside.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([5, 6])
})

test('a since the hub has not reached is ignored, not answered with resync', async () => {
  const { site, cookie } = await up()
  const client = await openSocket(site, cookie, '?since=500')
  await Bun.sleep(30)
  expect(client.frames).toEqual([])
})

test('a socket whose since is ahead of the hub is not sent the history the hub is still replaying', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie, '?since=3')
  for (let i = 1; i <= 5; i++) core.emit({ type: 'message.created', message: message(10 + i, ulid(1)) })
  await client.waitFor(2)
  await Bun.sleep(30)
  expect(client.frames.map((f) => (f as { event: { seq: number } }).event.seq)).toEqual([4, 5])
})

test('two sockets both get each event once', async () => {
  const { core, site, cookie } = await up()
  const other = await signedIn(site.base, core.rigged)
  const a = await openSocket(site, cookie)
  const b = await openSocket(site, other)
  core.emit({ type: 'message.created', message: message(5, ulid(1)) })
  core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(5) })
  await a.waitFor(2)
  await b.waitFor(2)
  await Bun.sleep(30)
  expect(eventTypes(a.frames)).toEqual(['message.created', 'conversation.read'])
  expect(eventTypes(b.frames)).toEqual(['message.created', 'conversation.read'])
})

test('dashboard.updated is forwarded as an event frame', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie)
  core.emit({ type: 'dashboard.updated', state: core.dashboard })
  await client.waitFor(1)
  expect(eventTypes(client.frames)).toEqual(['dashboard.updated'])
})

test('a foreign origin or an anonymous socket never upgrades', async () => {
  const { site, cookie } = await up()
  await openSocket(site, cookie, '', 'https://evil.test').then(
    () => expect.unreachable('upgraded'),
    () => undefined,
  )
  await openSocket(site, '').then(
    () => expect.unreachable('upgraded'),
    () => undefined,
  )
})

test('logout everywhere closes open sockets with 4401', async () => {
  const { site, cookie } = await up()
  const client = await openSocket(site, cookie)
  const response = await fetch(`${site.base}/api/logout-all`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: '{}',
  })
  expect(response.status).toBe(200)
  expect(await client.closed).toBe(4401)
})

test('logout closes the sockets of that session only', async () => {
  const { core, site, cookie } = await up()
  const other = await signedIn(site.base, core.rigged)
  const mine = await openSocket(site, cookie)
  const theirs = await openSocket(site, other)
  await fetch(`${site.base}/logout`, { method: 'POST', headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' }, body: '{}' })
  expect(await mine.closed).toBe(4401)
  core.emit({ type: 'message.created', message: message(5, ulid(1)) })
  await theirs.waitFor(1)
  expect(theirs.frames).toHaveLength(1)
})

test('a password change from another process closes the socket at the next recheck', async () => {
  const { core, site, cookie } = await up(undefined, { recheckMs: 30 })
  const client = await openSocket(site, cookie)
  await setPassword(core.rigged.dataDir, 'another correct horse battery')
  expect(await client.closed).toBe(4401)
})

interface FakeSocket extends HubSocket {
  compressed: boolean[]
  sent: string[]
  closedWith: [number, string | undefined][]
  buffered: number
  fail: boolean
}

function fakeSocket(sessionId = 's1'): FakeSocket {
  const socket: FakeSocket = {
    data: { sessionId, kind: 'cookie', check: () => Promise.resolve(true), since: undefined, api: 2 },
    sent: [],
    compressed: [],
    closedWith: [],
    buffered: 0,
    fail: false,
    send(text, compress) {
      if (socket.fail) throw new Error('socket is gone')
      socket.sent.push(text)
      socket.compressed.push(compress === true)
      return text.length
    },
    close(code, reason) {
      socket.closedWith.push([code ?? 1000, reason])
    },
    getBufferedAmount: () => socket.buffered,
  }
  return socket
}

test('a throwing socket send is logged and never stops delivery to the others or rethrows', () => {
  const core = fakeCore()
  const hub = createSocketHub({
    ctx: core.ctx,
    streams: { ownerOf: () => 's1', forget: () => undefined },
    recheckMs: 60_000,
  })
  hub.start()
  const broken = fakeSocket()
  const healthy = fakeSocket()
  hub.attach(broken)
  hub.attach(healthy)
  broken.fail = true
  expect(() => {
    hub.broadcast({ type: 'message.created', message: message(5, ulid(1)), seq: 1, at: 1 })
  }).not.toThrow()
  expect(healthy.sent).toHaveLength(1)
  expect(core.rigged.logged.some((entry) => entry.level === 'warn')).toBe(true)
  hub.stop()
})

test('a socket that falls too far behind is closed instead of buffering for ever', () => {
  const core = fakeCore()
  const hub = createSocketHub({
    ctx: core.ctx,
    streams: { ownerOf: () => undefined, forget: () => undefined },
    recheckMs: 60_000,
  })
  hub.start()
  const slow = fakeSocket()
  slow.buffered = 64 * 1024 * 1024
  hub.attach(slow)
  hub.broadcast({ type: 'message.created', message: message(5, ulid(1)), seq: 1, at: 1 })
  expect(slow.sent).toEqual([])
  expect(slow.closedWith[0]?.[0]).toBe(1013)
  hub.stop()
})

test('prefs and folders frames are pushed to every socket', () => {
  const core = fakeCore()
  const hub = createSocketHub({
    ctx: core.ctx,
    streams: { ownerOf: () => undefined, forget: () => undefined },
    recheckMs: 60_000,
  })
  hub.start()
  const socket = fakeSocket()
  hub.attach(socket)
  const frame: SocketFrame = { kind: 'prefs', prefs: { liveOnly: true, liveOnlyFolders: {}, pinned: [] } }
  hub.push(frame)
  expect(socketFrameSchema.parse(JSON.parse(socket.sent[0] ?? ''))).toEqual(frame)
  hub.stop()
})

const boardJob = (id: string, done: number) => ({
  id,
  machineId: 'm1',
  name: `Job ${id}`,
  state: 'running' as const,
  done,
  fail: 0,
  diff: 0,
  silent: false,
  startedAt: 1,
  activityAt: 1,
  updatedAt: 1,
})

function kinds(frames: unknown[]): string[] {
  return frames.map((frame) => {
    const parsed = socketFrameSchema.parse(frame)
    return parsed.kind === 'dashboard' ? `patch ${String(parsed.patch.lists.jobs?.put.length ?? 0)}` : parsed.kind
  })
}

test('a client that understands it gets only the changed part of a dashboard, an older one the whole', async () => {
  const { core, site, cookie } = await up()
  const current = await openSocket(site, cookie, '?api=4')
  const older = await openSocket(site, cookie, '?api=3')
  core.emit({ type: 'dashboard.updated', state: { ...core.dashboard, jobs: [boardJob('a', 1), boardJob('b', 1)] } })
  core.emit({ type: 'dashboard.updated', state: { ...core.dashboard, jobs: [boardJob('a', 2), boardJob('b', 1)] } })
  await current.waitFor(2)
  await older.waitFor(2)
  expect(kinds(current.frames)).toEqual(['event', 'patch 1'])
  expect(kinds(older.frames)).toEqual(['event', 'event'])
})

test('a client that already has the newest dashboard gets the next one as a change', async () => {
  const { core, site, cookie } = await up((c) => {
    c.emit({ type: 'dashboard.updated', state: { ...c.dashboard, jobs: [boardJob('a', 1)] } })
  })
  const upToDate = await openSocket(site, cookie, '?since=1&api=4')
  const behind = await openSocket(site, cookie, '?since=0&api=4')
  await behind.waitFor(1)
  core.emit({ type: 'dashboard.updated', state: { ...core.dashboard, jobs: [boardJob('a', 2)] } })
  await upToDate.waitFor(1)
  await behind.waitFor(2)
  expect(kinds(upToDate.frames)).toEqual(['patch 1'])
  expect(kinds(behind.frames)).toEqual(['events', 'patch 1'])
})

test('after a resync the next dashboard is sent whole', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie, '?api=4')
  core.emit({ type: 'dashboard.updated', state: core.dashboard })
  core.emit({ type: 'resync' })
  core.emit({ type: 'dashboard.updated', state: { ...core.dashboard, jobs: [boardJob('a', 1)] } })
  await client.waitFor(3)
  expect(kinds(client.frames)).toEqual(['event', 'event', 'event'])
})
