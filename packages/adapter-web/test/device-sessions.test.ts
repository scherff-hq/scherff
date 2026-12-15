import { afterEach, expect, test } from 'bun:test'
import { ORIGIN } from './api-support'
import { call, newCode, openDeviceSocket, openSocket, pairBody, pairDevice, postPair, sites, upSite } from './pair-support'
import { setPassword } from '../src/server/auth/password'
import { cleanRigs } from '@scherff/sdk/testing'

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function refused(attempt: Promise<unknown>): Promise<boolean> {
  try {
    await attempt
    return false
  } catch {
    return true
  }
}

const status = async (up: Awaited<ReturnType<typeof upSite>>, auth: Parameters<typeof call>[2]) => (await call(up, '/api/boot', auth)).status

test('a password change ends the panel sessions and leaves the devices alone', async () => {
  const up = await upSite({}, { recheckMs: 40 })
  const paired = await pairDevice(up)
  const panelSocket = await openSocket(up.site, up.cookie)
  const deviceSocket = await openDeviceSocket(up, paired)
  await setPassword(up.dataDir, 'a brand new long password')
  expect(await status(up, { cookie: up.cookie })).toBe(401)
  expect(await status(up, { bearer: paired.bearer })).toBe(200)
  expect(await panelSocket.closed).toBe(4401)
  await Bun.sleep(50)
  expect(deviceSocket.ws.readyState).toBe(WebSocket.OPEN)
  deviceSocket.ws.close()
})

test('logout-all ends every panel session and every device and closes their sockets', async () => {
  const up = await upSite()
  const paired = await pairDevice(up)
  const panelSocket = await openSocket(up.site, up.cookie)
  const deviceSocket = await openDeviceSocket(up, paired)
  const out = await call(up, '/api/logout-all', { cookie: up.cookie }, { method: 'POST' })
  expect(out.status).toBe(200)
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
  expect(await panelSocket.closed).toBe(4401)
  expect(await deviceSocket.closed).toBe(4401)
  expect(await status(up, { cookie: up.cookie })).toBe(401)
  expect(await status(up, { bearer: paired.bearer })).toBe(401)
})

test('logout-all from a device also ends everything and sets no cookie', async () => {
  const up = await upSite()
  const paired = await pairDevice(up)
  const out = await call(up, '/api/logout-all', { bearer: paired.bearer }, { method: 'POST' })
  expect(out.status).toBe(200)
  expect(out.headers.get('set-cookie')).toBeNull()
  expect(await status(up, { cookie: up.cookie })).toBe(401)
  expect(await status(up, { bearer: paired.bearer })).toBe(401)
})

test('logout from a device removes only that device and sets no cookie', async () => {
  const up = await upSite()
  const one = await pairDevice(up, 'One')
  const two = await pairDevice(up, 'Two')
  const socket = await openDeviceSocket(up, one)
  const out = await call(up, '/logout', { bearer: one.bearer }, { method: 'POST' })
  expect(out.status).toBe(200)
  expect(out.headers.get('set-cookie')).toBeNull()
  expect(await socket.closed).toBe(4401)
  expect(await status(up, { bearer: one.bearer })).toBe(401)
  expect(await status(up, { bearer: two.bearer })).toBe(200)
  expect(await status(up, { cookie: up.cookie })).toBe(200)
})

test('logout from the panel removes only that session and still clears the cookie', async () => {
  const up = await upSite()
  const paired = await pairDevice(up)
  const out = await call(up, '/logout', { cookie: up.cookie }, { method: 'POST' })
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
  expect(await status(up, { cookie: up.cookie })).toBe(401)
  expect(await status(up, { bearer: paired.bearer })).toBe(200)
})

test('the websocket accepts a bearer with or without an origin and refuses a foreign one, a bad token and a query token', async () => {
  const up = await upSite()
  const paired = await pairDevice(up)
  const bare = await openDeviceSocket(up, paired)
  bare.ws.close()
  const same = await openDeviceSocket(up, paired, { origin: ORIGIN })
  same.ws.close()
  expect(await refused(openDeviceSocket(up, paired, { origin: 'https://evil.example.test' }))).toBe(true)
  expect(await refused(openDeviceSocket(up, { ...paired, bearer: { authorization: `Bearer ${'A'.repeat(43)}` } }))).toBe(true)
  const url = `${up.site.base.replace('http', 'ws')}/ws?token=${paired.token}`
  const query = new WebSocket(url)
  const opened = new Promise<boolean>((resolve, reject) => {
    query.onopen = () => {
      resolve(true)
    }
    query.onerror = () => {
      reject(new Error('refused'))
    }
  })
  expect(await refused(opened)).toBe(true)
})

test('only device sockets get a beat and a revoked token closes an idle socket on the next check', async () => {
  const up = await upSite({}, { beatMs: 30, recheckMs: 40 })
  const paired = await pairDevice(up)
  const device = await openDeviceSocket(up, paired)
  const panel = await openSocket(up.site, up.cookie)
  await device.waitFor(2)
  expect(device.frames.slice(0, 2)).toEqual([{ kind: 'beat' }, { kind: 'beat' }])
  expect(panel.frames.filter((f) => (f as { kind: string }).kind === 'beat')).toEqual([])
  await up.core.rigged.ctx.kv.delete(`device:${paired.id}`)
  expect(await device.closed).toBe(4401)
  panel.ws.close()
})

test('an open device socket keeps lastSeen moving', async () => {
  const up = await upSite({}, { recheckMs: 40 })
  const paired = await pairDevice(up)
  const kv = up.core.rigged.ctx.kv
  const record = (await kv.get(`device:${paired.id}`)) as Record<string, unknown>
  const old = Date.now() - 10 * 60_000
  await kv.put(`device:${paired.id}`, { ...record, lastSeen: old })
  const socket = await openDeviceSocket(up, paired)
  let seen = old
  for (let i = 0; i < 100 && seen === old; i++) {
    await Bun.sleep(20)
    seen = ((await kv.get(`device:${paired.id}`)) as { lastSeen: number }).lastSeen
  }
  expect(seen).toBeGreaterThan(old)
  socket.ws.close()
})

test('logout-all makes a pairing link that is still open useless', async () => {
  const up = await upSite()
  const code = newCode(up)
  expect((await call(up, '/api/logout-all', { cookie: up.cookie }, { method: 'POST' })).status).toBe(200)
  expect((await postPair(up, pairBody(code))).status).toBe(401)
})
