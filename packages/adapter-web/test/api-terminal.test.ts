import { afterEach, expect, test } from 'bun:test'
import { ORIGIN, openSocket, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, fakeCore, message, ulid } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up() {
  const core = fakeCore()
  const site = await startSite(core)
  sites.push(site)
  await settle(core)
  return { core, site, cookie: await signedIn(site.base, core.rigged) }
}

function post(site: Site, path: string, cookie: string | undefined, body: unknown, origin: string | null = ORIGIN): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cookie !== undefined) headers.cookie = cookie
  if (origin !== null) headers.origin = origin
  return fetch(`${site.base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
}

test('anonymous and foreign-origin terminal requests are refused before the context', async () => {
  const { core, site, cookie } = await up()
  expect((await post(site, '/api/term/open', undefined, { conversationId: ulid(1) })).status).toBe(401)
  expect((await post(site, '/api/term/open', cookie, { conversationId: ulid(1) }, 'https://evil.test')).status).toBe(403)
  expect((await post(site, '/api/term/input', cookie, { streamId: ulid(900), input: { typed: 'x' } }, null)).status).toBe(403)
  expect(core.term).toEqual({ opened: [], inputs: [], closed: [] })
})

test('open returns the stream and the first screen', async () => {
  const { core, site, cookie } = await up()
  const response = await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ streamId: ulid(900), cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: '' })
  expect(core.term.opened).toEqual([ulid(1)])
})

test('open explains why it cannot, with the context code', async () => {
  const { core, site, cookie } = await up()
  for (const code of ['session_ended', 'terminal_no_pane', 'offline', 'terminal_failed', 'not_supported'] as const) {
    core.termOpen = () => ({ ok: false, code })
    const response = await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: false, code })
  }
  core.termOpen = () => ({ ok: false, code: 'action_stale' })
  expect((await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })).status).toBe(404)
  expect((await post(site, '/api/term/open', cookie, {})).status).toBe(400)
})

test('input validates the payload and reports a lost stream', async () => {
  const { core, site, cookie } = await up()
  await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
  const ok = await post(site, '/api/term/input', cookie, { streamId: ulid(900), input: { run: 'ls' } })
  expect(ok.status).toBe(200)
  expect(core.term.inputs).toEqual([{ streamId: ulid(900), input: { run: 'ls' } }])
  for (const body of [
    { input: { typed: 'x' } },
    { streamId: ulid(900) },
    { streamId: ulid(900), input: {} },
    { streamId: ulid(900), input: { typed: 'a'.repeat(2001) } },
  ]) {
    expect((await post(site, '/api/term/input', cookie, body)).status).toBe(400)
  }
  const lost = await post(site, '/api/term/input', cookie, { streamId: ulid(901), input: { typed: 'x' } })
  expect(lost.status).toBe(404)
  expect(await lost.json()).toEqual({ ok: false, code: 'action_stale' })
  expect(core.term.inputs).toHaveLength(1)
})

test('ping keeps a stream alive and close ends it', async () => {
  const { core, site, cookie } = await up()
  await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
  expect((await post(site, '/api/term/ping', cookie, { streamId: ulid(900) })).status).toBe(200)
  expect((await post(site, '/api/term/ping', cookie, { streamId: ulid(901) })).status).toBe(404)
  expect((await post(site, '/api/term/ping', cookie, {})).status).toBe(400)
  expect((await post(site, '/api/term/close', cookie, { streamId: ulid(900) })).status).toBe(200)
  expect(core.term.closed).toEqual([ulid(900)])
  expect((await post(site, '/api/term/input', cookie, { streamId: ulid(900), input: { typed: 'x' } })).status).toBe(404)
})

test('another web session cannot use or close a stream it did not open', async () => {
  const { core, site, cookie } = await up()
  await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
  const other = await signedIn(site.base, core.rigged)
  expect((await post(site, '/api/term/input', other, { streamId: ulid(900), input: { typed: 'x' } })).status).toBe(404)
  expect((await post(site, '/api/term/close', other, { streamId: ulid(900) })).status).toBe(404)
  expect(core.term.inputs).toEqual([])
  expect(core.term.closed).toEqual([])
})

test('terminal events reach the opening session live, are not replayed to a later socket, and the last socket closing closes its streams', async () => {
  const { core, site, cookie } = await up()
  core.emit({ type: 'message.created', message: message(5, ulid(1)) })
  await Bun.sleep(20)
  const first = await openSocket(site, cookie)
  await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
  core.emit({ type: 'term.data', streamId: ulid(900), data: 'hello' })
  core.emit({ type: 'term.reset', streamId: ulid(900), view: { cols: 1, rows: 1, cursorX: 0, cursorY: 0, snapshot: '' } })
  core.emit({ type: 'term.end', streamId: ulid(900) })
  await first.waitFor(3)
  expect(first.frames.map((f) => (f as { event: { type: string } }).event.type)).toEqual(['term.data', 'term.reset', 'term.end'])
  const second = await openSocket(site, cookie, '?since=0')
  await second.waitFor(1)
  await Bun.sleep(50)
  expect(second.frames.map((f) => (f as { event: { type: string } }).event.type)).toEqual(['message.created'])
  first.ws.close()
  await Bun.sleep(50)
  expect(core.term.closed).toEqual([])
  await post(site, '/api/term/open', cookie, { conversationId: ulid(2) })
  second.ws.close()
  for (let i = 0; i < 100 && core.term.closed.length === 0; i++) await Bun.sleep(5)
  expect(core.term.closed).toEqual([ulid(900)])
})

test('terminal events of a stream another session opened never reach this socket', async () => {
  const { core, site, cookie } = await up()
  const other = await signedIn(site.base, core.rigged)
  const mine = await openSocket(site, cookie)
  const theirs = await openSocket(site, other)
  await post(site, '/api/term/open', other, { conversationId: ulid(1) })
  core.emit({ type: 'term.data', streamId: ulid(900), data: 'secret' })
  await theirs.waitFor(1)
  await Bun.sleep(30)
  expect(theirs.frames).toHaveLength(1)
  expect(mine.frames).toEqual([])
})

test('input over the terminal byte cap is refused before the context, input at the cap passes', async () => {
  const { core, site, cookie } = await up()
  await post(site, '/api/term/open', cookie, { conversationId: ulid(1) })
  const send = (input: unknown) => post(site, '/api/term/input', cookie, { streamId: ulid(900), input })
  expect((await send({ typed: '\u20ac'.repeat(1366) })).status).toBe(400)
  expect((await send({ run: '\u20ac'.repeat(700), typed: 'a'.repeat(2000) })).status).toBe(400)
  expect(core.term.inputs).toEqual([])
  expect((await send({ typed: '\u20ac'.repeat(1365) + 'a' })).status).toBe(200)
  expect((await send({ run: 'a'.repeat(2000), typed: 'b'.repeat(2000), keys: ['Up'] })).status).toBe(200)
  expect(core.term.inputs).toHaveLength(2)
})
