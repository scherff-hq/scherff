import { afterEach, expect, test } from 'bun:test'
import type { AdapterKv } from '@scherff/sdk'
import { createDevices } from '../src/server/auth/devices'
import { createGuard } from '../src/server/auth/guard'
import { createSessions, type WebSessions } from '../src/server/auth/sessions'
import { revokeAllSessions } from '../src/server/auth/password'
import { cleanRigs, rig } from '@scherff/sdk/testing'

afterEach(cleanRigs)

function held(kv: AdapterKv) {
  let gate: Promise<void> | undefined
  let started!: () => void
  let reached = new Promise<void>((resolve) => {
    started = resolve
  })
  const wrapped: AdapterKv = {
    ...kv,
    get: (key) => kv.get(key),
    put: async (key, value) => {
      if (gate !== undefined) {
        started()
        await gate
      }
      await kv.put(key, value)
    },
    delete: (key) => kv.delete(key),
    list: (prefix) => kv.list(prefix),
  }
  return {
    kv: wrapped,
    hold(): () => void {
      let open!: () => void
      gate = new Promise<void>((resolve) => {
        open = resolve
      })
      reached = new Promise<void>((resolve) => {
        started = resolve
      })
      return () => {
        gate = undefined
        open()
      }
    },
    reached: () => reached,
  }
}

async function aged() {
  const rigged = rig()
  let time = 1_000_000
  const sessions = createSessions(rigged.ctx.kv, rigged.dataDir, () => time)
  const cookie = await sessions.create()
  time += 120_000
  const session = await sessions.verify(cookie)
  if (session === undefined) throw new Error('missing')
  return { rigged, sessions, cookie, session, advance: (ms: number) => void (time += ms) }
}

test('a revoke between verify and touch is not undone by the touch', async () => {
  const s = await aged()
  await s.sessions.revoke(s.session)
  expect(await s.sessions.touch(s.session)).toBe(false)
  expect(await s.sessions.verify(s.cookie)).toBeUndefined()
  expect(await s.rigged.ctx.kv.get(`session:${s.session.id}`)).toBeUndefined()
  expect(await s.sessions.alive(s.session)).toBe(false)
})

test('a revokeAll between verify and touch is not undone by the touch', async () => {
  const s = await aged()
  await s.sessions.revokeAll()
  expect(await s.sessions.touch(s.session)).toBe(false)
  expect(await s.sessions.verify(s.cookie)).toBeUndefined()
  expect(await s.sessions.alive(s.session)).toBe(false)
})

test('a generation bump between verify and touch is not undone by the touch', async () => {
  const s = await aged()
  revokeAllSessions(s.rigged.dataDir)
  expect(await s.sessions.touch(s.session)).toBe(false)
  expect(await s.sessions.verify(s.cookie)).toBeUndefined()
  expect(await s.sessions.alive(s.session)).toBe(false)
})

test('a live session is renewed with its own stored generation and stays alive', async () => {
  const s = await aged()
  const before = (await s.rigged.ctx.kv.get(`session:${s.session.id}`)) as { generation: number }
  expect(await s.sessions.touch(s.session)).toBe(true)
  const after = (await s.rigged.ctx.kv.get(`session:${s.session.id}`)) as { generation: number }
  expect(after.generation).toBe(before.generation)
  expect(await s.sessions.alive(s.session)).toBe(true)
})

test('a revoke issued while a touch is writing ends with the session gone', async () => {
  const rigged = rig()
  const gate = held(rigged.ctx.kv)
  let time = 1_000_000
  const sessions = createSessions(gate.kv, rigged.dataDir, () => time)
  const cookie = await sessions.create()
  time += 120_000
  const session = await sessions.verify(cookie)
  if (session === undefined) throw new Error('missing')
  const release = gate.hold()
  const touching = sessions.touch(session)
  await gate.reached()
  const revoking = sessions.revoke(session)
  release()
  await Promise.all([touching, revoking])
  expect(await sessions.verify(cookie)).toBeUndefined()
})

test('a revokeAll issued while a create is writing leaves no valid login', async () => {
  const rigged = rig()
  const gate = held(rigged.ctx.kv)
  const sessions = createSessions(gate.kv, rigged.dataDir)
  const release = gate.hold()
  const creating = sessions.create()
  await gate.reached()
  const revoking = sessions.revokeAll()
  release()
  const [cookie] = await Promise.all([creating, revoking])
  expect(await sessions.verify(cookie)).toBeUndefined()
})

test('the guard answers 401 when the session vanishes while it is being touched', async () => {
  const rigged = rig()
  const real = createSessions(rigged.ctx.kv, rigged.dataDir)
  const cookie = await real.create()
  const gone: WebSessions = { ...real, alive: () => Promise.resolve(false) }
  const scope = { publicOrigin: 'http://127.0.0.1', basePath: '/' }
  const request = () => new Request('http://127.0.0.1/api/boot', { headers: { cookie: `scherff_web=${cookie}` } })
  const devices = createDevices(rigged.ctx.kv, rigged.dataDir)
  const live = await createGuard(scope, real, devices)(request())
  expect('ok' in live).toBe(true)
  const refused = await createGuard(scope, gone, devices)(request())
  expect(refused instanceof Response && refused.status).toBe(401)
})
