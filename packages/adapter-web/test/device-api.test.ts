import { afterEach, expect, test } from 'bun:test'
import { ORIGIN } from './api-support'
import { call, codeOf, openDeviceSocket, openSocket, pairDevice, postPair, sites, upSite } from './pair-support'
import { cleanRigs } from '@scherff/sdk/testing'

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

interface Listed {
  devices: { id: string; name: string; current: boolean }[]
}

test('the panel lists devices with the asking one marked and a device cannot make a new pair link', async () => {
  const up = await upSite()
  const first = await pairDevice(up, 'First')
  const second = await pairDevice(up, 'Second')
  const panel = (await (await call(up, '/api/devices', { cookie: up.cookie })).json()) as Listed
  expect(panel.devices.map((d) => d.name).sort()).toEqual(['First', 'Second'])
  expect(panel.devices.every((d) => !d.current)).toBe(true)
  const mine = (await (await call(up, '/api/devices', { bearer: second.bearer })).json()) as Listed
  expect(mine.devices.find((d) => d.current)?.id).toBe(second.id)
  expect(mine.devices.filter((d) => d.current)).toHaveLength(1)
  const refused = await call(up, '/api/devices/pair', { bearer: first.bearer }, { method: 'POST' })
  expect(refused.status).toBe(403)
  expect(await refused.json()).toEqual({ code: 'forbidden' })
})

test('the panel makes a pair link that pairs a device once', async () => {
  const up = await upSite()
  const made = await call(up, '/api/devices/pair', { cookie: up.cookie }, { method: 'POST' })
  expect(made.status).toBe(200)
  const { link, expiresAt } = (await made.json()) as { link: string; expiresAt: number }
  expect(link).toMatch(new RegExp(`^${ORIGIN}/pair#c=[A-Za-z0-9_-]{43}$`))
  expect(expiresAt).toBeGreaterThan(Date.now())
  const body = { code: codeOf(link), name: 'Phone', platform: 'android', appVersion: '1.0.0' }
  expect((await postPair(up, body)).status).toBe(200)
  expect((await postPair(up, body)).status).toBe(401)
})

test('revoke removes a device, answers 404 for an unknown one and closes its socket at once', async () => {
  const up = await upSite()
  const paired = await pairDevice(up)
  const socket = await openDeviceSocket(up, paired)
  const revoke = (id: string) => call(up, '/api/devices/revoke', { cookie: up.cookie }, { method: 'POST', body: JSON.stringify({ id }) })
  expect((await revoke('f'.repeat(64))).status).toBe(404)
  expect((await revoke('nope')).status).toBe(400)
  expect((await revoke(paired.id)).status).toBe(200)
  expect(await socket.closed).toBe(4401)
  expect((await call(up, '/api/boot', { bearer: paired.bearer })).status).toBe(401)
})

test('a changed device list is pushed to open sockets and current is not in the frame', async () => {
  const up = await upSite()
  const panel = await openSocket(up.site, up.cookie)
  await pairDevice(up, 'Tablet')
  await panel.waitFor(1)
  const frame = panel.frames.find((f) => (f as { kind: string }).kind === 'devices') as { devices: Record<string, unknown>[] }
  expect(frame.devices.map((d) => d.name)).toEqual(['Tablet'])
  expect('current' in (frame.devices[0] ?? {})).toBe(false)
  panel.ws.close()
})
