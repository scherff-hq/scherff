import { afterEach, expect, test } from 'bun:test'
import type { AdapterKv } from '@scherff/sdk'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDevices, revokeAllDevices } from '../src/server/auth/devices'
import { readGeneration } from '../src/server/auth/password'
import { cleanRigs, rig } from '@scherff/sdk/testing'

afterEach(cleanRigs)

const INPUT = { name: 'Phone', platform: 'android', appVersion: '1.0.0' } as const

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing')
  return value
}

function setup(idleDays: number | null = 180) {
  const rigged = rig()
  let time = 1_000_000
  const clock = { now: () => time, advance: (ms: number) => void (time += ms) }
  const devices = createDevices(rigged.ctx.kv, rigged.dataDir, { idleDays, now: clock.now })
  return { rigged, devices, clock }
}

test('a created device verifies by its token and the token is never stored in clear', async () => {
  const { rigged, devices } = setup()
  const { token, device } = await devices.create(INPUT)
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(device.id).toMatch(/^[0-9a-f]{64}$/)
  expect((await devices.verify(token))?.id).toBe(device.id)
  expect(await devices.verify('x'.repeat(43))).toBeUndefined()
  expect(await devices.verify('short')).toBeUndefined()
  expect(JSON.stringify(await rigged.ctx.kv.list(''))).not.toContain(token)
})

test('pairs a desktop device and keeps the session after a restart', async () => {
  const { rigged, devices, clock } = setup()
  const { token, device } = await devices.create({ name: 'Mac', platform: 'desktop', appVersion: '1.0.0' })
  expect(device.platform).toBe('desktop')
  const restarted = createDevices(rigged.ctx.kv, rigged.dataDir, { idleDays: 180, now: clock.now })
  const again = await restarted.verify(token)
  expect(again).toMatchObject({ id: device.id, name: 'Mac', platform: 'desktop', appVersion: '1.0.0' })
  expect((await restarted.list()).map((d) => d.platform)).toEqual(['desktop'])
})

test('lastSeen is written at most once a minute', async () => {
  const { devices, clock } = setup()
  const { token } = await devices.create(INPUT)
  const first = await devices.verify(token)
  clock.advance(30_000)
  await devices.touch(must(first))
  expect((await devices.verify(token))?.lastSeen).toBe(1_000_000)
  clock.advance(31_000)
  await devices.touch(must(first))
  expect((await devices.verify(token))?.lastSeen).toBe(1_061_000)
})

test('a device unused for the idle limit stops verifying and one in use keeps living', async () => {
  const { devices, clock } = setup(2)
  const idle = await devices.create(INPUT)
  const busy = await devices.create(INPUT)
  const day = 24 * 60 * 60_000
  clock.advance(day)
  await devices.touch(must(await devices.verify(busy.token)))
  clock.advance(day + 1000)
  expect(await devices.verify(idle.token)).toBeUndefined()
  expect(await devices.verify(busy.token)).toBeDefined()
})

test('a null idle limit never expires a device', async () => {
  const { devices, clock } = setup(null)
  const { token } = await devices.create(INPUT)
  clock.advance(10 * 365 * 24 * 60 * 60_000)
  expect(await devices.verify(token)).toBeDefined()
})

test('list is newest seen first and revoke removes one and reports unknown ids', async () => {
  const { devices, clock } = setup()
  const a = await devices.create({ ...INPUT, name: 'A' })
  clock.advance(120_000)
  const b = await devices.create({ ...INPUT, name: 'B' })
  expect((await devices.list()).map((d) => d.name)).toEqual(['B', 'A'])
  expect(await devices.revoke(a.device.id)).toBe(true)
  expect(await devices.revoke(a.device.id)).toBe(false)
  expect(await devices.verify(a.token)).toBeUndefined()
  expect(await devices.verify(b.token)).toBeDefined()
})

test('revokeAll and the generation file drop every device, also from another process', async () => {
  const { rigged, devices } = setup()
  const a = await devices.create(INPUT)
  const b = await devices.create(INPUT)
  await devices.revokeAll()
  expect(await devices.verify(a.token)).toBeUndefined()
  const c = await devices.create(INPUT)
  revokeAllDevices(rigged.dataDir)
  expect(readGeneration(rigged.dataDir, 'device-generation')).toBe(1)
  expect(await devices.verify(c.token)).toBeUndefined()
  expect(await devices.verify(b.token)).toBeUndefined()
  expect(readGeneration(rigged.dataDir)).toBe(0)
})

test('an unreadable generation file counts as zero and listeners hear changes', async () => {
  const { rigged, devices } = setup()
  writeFileSync(join(rigged.dataDir, 'device-generation'), 'nonsense')
  const events: unknown[] = []
  devices.onChange((change) => events.push(change))
  const { device } = await devices.create(INPUT)
  await devices.revoke(device.id)
  await devices.revokeAll()
  expect(events).toEqual([{ type: 'paired' }, { type: 'revoked', id: device.id }, { type: 'revoked' }])
})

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

async function oldDevice(idleSetup = setup()) {
  const created = await idleSetup.devices.create(INPUT)
  idleSetup.clock.advance(120_000)
  const device = must(await idleSetup.devices.verify(created.token))
  return { ...idleSetup, token: created.token, device }
}

test('a revoke between verify and touch is not undone by the touch', async () => {
  const s = await oldDevice()
  await s.devices.revoke(s.device.id)
  expect(await s.devices.touch(s.device)).toBe(false)
  expect(await s.devices.verify(s.token)).toBeUndefined()
  expect(await s.rigged.ctx.kv.get(`device:${s.device.id}`)).toBeUndefined()
})

test('a revokeAll between verify and touch is not undone by the touch', async () => {
  const s = await oldDevice()
  await s.devices.revokeAll()
  expect(await s.devices.touch(s.device)).toBe(false)
  expect(await s.devices.verify(s.token)).toBeUndefined()
  expect(await s.rigged.ctx.kv.get(`device:${s.device.id}`)).toBeUndefined()
})

test('a generation bump between verify and touch is not undone by the touch', async () => {
  const s = await oldDevice()
  revokeAllDevices(s.rigged.dataDir)
  expect(await s.devices.touch(s.device)).toBe(false)
  expect(await s.devices.verify(s.token)).toBeUndefined()
  revokeAllDevices(s.rigged.dataDir)
  expect(await s.devices.touch(s.device)).toBe(false)
})

test('a touch still reports a live device as present, also when it writes nothing', async () => {
  const s = await oldDevice()
  expect(await s.devices.touch(s.device)).toBe(true)
  expect(await s.devices.touch(s.device)).toBe(true)
})

test('a revoke issued while a touch is writing ends with the device gone', async () => {
  const rigged = rig()
  const gate = held(rigged.ctx.kv)
  let time = 1_000_000
  const devices = createDevices(gate.kv, rigged.dataDir, { now: () => time })
  const { token } = await devices.create(INPUT)
  time += 120_000
  const device = must(await devices.verify(token))
  const release = gate.hold()
  const touching = devices.touch(device)
  await gate.reached()
  const revoking = devices.revoke(device.id)
  release()
  await Promise.all([touching, revoking])
  expect(await devices.verify(token)).toBeUndefined()
  expect(await rigged.ctx.kv.get(`device:${device.id}`)).toBeUndefined()
})

test('a revokeAll issued while a create is writing leaves no valid device', async () => {
  const rigged = rig()
  const gate = held(rigged.ctx.kv)
  const devices = createDevices(gate.kv, rigged.dataDir)
  const release = gate.hold()
  const creating = devices.create(INPUT)
  await gate.reached()
  const revoking = devices.revokeAll()
  release()
  const [{ token }] = await Promise.all([creating, revoking])
  expect(await devices.verify(token)).toBeUndefined()
})

test('a touch keeps the stored generation of the record', async () => {
  const s = await oldDevice()
  const before = (await s.rigged.ctx.kv.get(`device:${s.device.id}`)) as { generation: number }
  await s.devices.touch(s.device)
  const after = (await s.rigged.ctx.kv.get(`device:${s.device.id}`)) as { generation: number; lastSeen: number }
  expect(after.generation).toBe(before.generation)
  expect(after.lastSeen).toBeGreaterThan(s.device.createdAt)
})
