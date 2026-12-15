import { expect, test } from 'bun:test'
import { createApiClient } from '../src/api-client'
import { createDevices } from '../src/control/devices'
import { applyFrame, createState } from '../src/state'
import { fakeApi, flush, manualTimers } from './support'

const ID_A = 'a'.repeat(64)
const ID_B = 'b'.repeat(64)
const LINK = 'https://panel.example.test/pair#c=abc'

function device(id: string, name: string, lastSeen = 1000) {
  return { id, name, platform: 'android' as const, appVersion: '1.0.0', createdAt: 1, lastSeen, current: false }
}

function record(id: string, name: string) {
  return { id, name, platform: 'android' as const, appVersion: '1.0.0', createdAt: 1, lastSeen: 1000 }
}

function rig(startAt = 1_000_000) {
  const state = createState()
  const fake = fakeApi('/app/')
  const timers = manualTimers()
  const clock = { now: startAt }
  const listed = { value: [device(ID_A, 'Phone')] }
  fake.on('GET', 'devices', () => ({ body: { devices: listed.value } }))
  fake.on('POST', 'devices/pair', () => ({ body: { link: LINK, expiresAt: clock.now + 600_000 } }))
  fake.on('POST', 'devices/revoke', () => ({ body: {} }))
  const api = createApiClient({ fetch: fake.fetch, base: '/app/' })
  const devices = createDevices({ state, api, now: () => clock.now, schedule: timers.schedule })
  return { state, fake, timers, clock, listed, devices }
}

test('the api client lists devices, asks for a pair link and removes one', async () => {
  const fake = fakeApi('/app/')
  fake.on('GET', 'devices', () => ({ body: { devices: [device(ID_A, 'Phone')] } }))
  fake.on('POST', 'devices/pair', () => ({ body: { link: LINK, expiresAt: 5 } }))
  fake.on('POST', 'devices/revoke', () => ({ body: {} }))
  const api = createApiClient({ fetch: fake.fetch, base: '/app/' })
  expect((await api.devices()).map((item) => item.name)).toEqual(['Phone'])
  expect(await api.pairLink()).toEqual({ link: LINK, expiresAt: 5 })
  await api.revokeDevice(ID_A)
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual(['GET devices', 'POST devices/pair', 'POST devices/revoke'])
  expect(fake.calls[2]?.body).toEqual({ id: ID_A })
})

test('a devices frame is kept in the state and tells the listeners', () => {
  const state = createState()
  let heard = 0
  state.listeners.add(() => {
    heard += 1
  })
  expect(state.devices).toBeUndefined()
  applyFrame(state, { kind: 'devices', devices: [record(ID_A, 'Phone')] })
  expect(state.devices?.map((item) => item.name)).toEqual(['Phone'])
  expect(heard).toBe(1)
})

test('the view is empty until the list is loaded, then holds the devices', async () => {
  const { devices } = rig()
  expect(devices.view().devices).toBeUndefined()
  await devices.load()
  expect(devices.view().devices?.map((item) => item.name)).toEqual(['Phone'])
  expect(devices.view().failed).toBe(false)
})

test('a list that cannot be read is a failure in the view and a later load clears it', async () => {
  const { devices, fake } = rig()
  fake.on('GET', 'devices', () => ({ status: 500, body: { code: 'oops' } }))
  await devices.load()
  expect(devices.view().failed).toBe(true)
  fake.on('GET', 'devices', () => ({ body: { devices: [] } }))
  await devices.load()
  expect(devices.view()).toMatchObject({ failed: false, devices: [] })
})

test('pairing shows the link with the time left and counts down once a second', async () => {
  const { devices, timers, clock } = rig()
  await devices.startPairing()
  expect(devices.view().pairing).toMatchObject({ link: LINK, secondsLeft: 600, clock: '10:00', expired: false })
  clock.now += 1000
  timers.fire()
  expect(devices.view().pairing).toMatchObject({ secondsLeft: 599, clock: '9:59' })
  expect(timers.delays).toEqual([1000, 1000])
})

test('when the time is up the view says expired and the countdown stops', async () => {
  const { devices, timers, clock } = rig()
  await devices.startPairing()
  clock.now += 600_000
  timers.fire()
  expect(devices.view().pairing).toMatchObject({ secondsLeft: 0, clock: '0:00', expired: true })
  expect(timers.delays).toEqual([1000])
})

test('a new code replaces the expired one', async () => {
  const { devices, timers, clock, fake } = rig()
  await devices.startPairing()
  clock.now += 600_000
  timers.fire()
  await devices.startPairing()
  expect(devices.view().pairing).toMatchObject({ expired: false, secondsLeft: 600 })
  expect(fake.calls.filter((call) => call.path === 'devices/pair').length).toBe(2)
})

test('closing the pairing drops the code and stops the countdown', async () => {
  const { devices, timers } = rig()
  await devices.startPairing()
  devices.closePairing()
  expect(devices.view().pairing).toBeUndefined()
  timers.fire()
  expect(devices.view().pairing).toBeUndefined()
})

test('a pair link that cannot be made is reported and leaves no code', async () => {
  const { devices, fake } = rig()
  fake.on('POST', 'devices/pair', () => ({ status: 403, body: { code: 'forbidden' } }))
  await devices.startPairing()
  expect(devices.view()).toMatchObject({ pairing: undefined, pairFailed: true })
  fake.on('POST', 'devices/pair', () => ({ body: { link: LINK, expiresAt: 1_600_000 } }))
  await devices.startPairing()
  expect(devices.view().pairFailed).toBe(false)
})

test('issuing a link for this phone gives the link and shows no code', async () => {
  const { devices } = rig()
  expect(await devices.issueLink()).toBe(LINK)
  expect(devices.view().pairing).toBeUndefined()
})

test('a devices frame with a new device closes the code and reloads the list', async () => {
  const { devices, state, listed, fake } = rig()
  await devices.load()
  await devices.startPairing()
  listed.value = [device(ID_B, 'New phone'), device(ID_A, 'Phone')]
  applyFrame(state, { kind: 'devices', devices: listed.value.map((item) => record(item.id, item.name)) })
  await flush()
  expect(devices.view().pairing).toBeUndefined()
  expect(devices.view().devices?.map((item) => item.name)).toEqual(['New phone', 'Phone'])
  expect(fake.calls.filter((call) => call.path === 'devices').length).toBe(2)
})

test('a devices frame for a removal reloads the list and leaves an open code alone', async () => {
  const { devices, state, listed } = rig()
  await devices.load()
  await devices.startPairing()
  listed.value = []
  applyFrame(state, { kind: 'devices', devices: [] })
  await flush()
  expect(devices.view().devices).toEqual([])
  expect(devices.view().pairing).toBeDefined()
})

test('removing a device sends its id and reloads the list', async () => {
  const { devices, listed, fake } = rig()
  await devices.load()
  listed.value = []
  expect(await devices.remove(ID_A)).toBe(true)
  expect(fake.calls.find((call) => call.path === 'devices/revoke')?.body).toEqual({ id: ID_A })
  expect(devices.view().devices).toEqual([])
})

test('a removal the hub refuses is reported as false', async () => {
  const { devices, fake } = rig()
  fake.on('POST', 'devices/revoke', () => ({ status: 404, body: { code: 'device_unknown' } }))
  expect(await devices.remove(ID_A)).toBe(false)
})

test('listeners hear every change and stop after dispose', async () => {
  const { devices, state } = rig()
  let heard = 0
  devices.subscribe(() => {
    heard += 1
  })
  await devices.load()
  expect(heard).toBeGreaterThan(0)
  devices.dispose()
  const before = heard
  applyFrame(state, { kind: 'devices', devices: [] })
  await flush()
  expect(heard).toBe(before)
})
