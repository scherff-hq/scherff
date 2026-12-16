import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { encode } from 'uqr'
import { applyFrame, en, setUiLocale, tr } from '@scherff/client'
import type { ListedDevice } from '@scherff/client/schemas'
import { controlRig as baseRig, flush } from './support'
import type { ControlRig } from './support'
import { must } from '../list/support'

const controlRig = (options: Parameters<typeof baseRig>[0] = {}) => baseRig({ section: 'devices', ...options })

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const ID_A = 'a'.repeat(64)
const ID_B = 'b'.repeat(64)

function device(id: string, name: string, extra: Partial<ListedDevice> = {}): ListedDevice {
  return { id, name, platform: 'android', appVersion: '1.0.0', createdAt: 1, lastSeen: 1_000_000, current: false, ...extra }
}

async function opened(options: Parameters<typeof controlRig>[0] = {}) {
  const rig = await controlRig({ devices: [device(ID_A, 'Pixel'), device(ID_B, 'Tablet')], ...options })
  await flush()
  return rig
}

const names = (rig: ControlRig): string[] => rig.all('device-name').map((el) => el.textContent)
const row = (rig: ControlRig, id: string): HTMLElement => must(rig.by('device', 'id', id))

function tick(rig: ControlRig, ms: number): void {
  setSystemTime(new Date(Date.now() + ms))
  for (let round = 0; round < 6; round += 1) {
    act(() => {
      rig.timers.fire()
    })
  }
}

test('the devices section lists each device with its last seen time and a remove button', async () => {
  const rig = await opened()
  expect(rig.one('santral-title').textContent).toBe(en['devices.heading'])
  expect(names(rig)).toEqual(['Pixel', 'Tablet'])
  expect(rig.all('device-seen')[0]?.textContent).toContain(en['devices.last_seen'].replace('{when}', ''))
  expect(rig.all('device-remove').length).toBe(2)
  expect(rig.text('device-hint')).toBe(en['devices.hint'])
})

test('no devices says so', async () => {
  const rig = await opened({ devices: [] })
  expect(rig.one('devices').textContent).toContain(en['devices.empty'])
})

test('a list that cannot be read says so', async () => {
  const rig = await baseRig({ open: false })
  rig.fake.on('GET', 'devices', () => ({ status: 500, body: { code: 'oops' } }))
  rig.press('ctl-open')
  await flush()
  await rig.show('devices')
  expect(rig.one('devices').textContent).toContain(en['devices.load_failed'])
})

test('removing a device asks first and sends only its id after yes', async () => {
  const rig = await opened()
  const remove = (): HTMLElement => must(row(rig, ID_A).querySelector<HTMLElement>('[data-testid=device-remove]'))
  rig.answers.confirm = false
  rig.press(remove())
  await flush()
  expect(rig.confirms).toEqual([en['devices.remove_confirm'].replace('{device}', 'Pixel')])
  expect(rig.calls('devices/revoke')).toEqual([])
  rig.answers.confirm = true
  rig.press(remove())
  await flush()
  expect(rig.calls('devices/revoke').map((call) => call.body)).toEqual([{ id: ID_A }])
  expect(names(rig)).toEqual(['Tablet'])
})

test('a removal the hub refuses shows a message', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'devices/revoke', () => ({ status: 404, body: { code: 'device_unknown' } }))
  rig.press(must(row(rig, ID_A).querySelector<HTMLElement>('[data-testid=device-remove]')))
  await flush()
  expect(rig.toasts).toEqual([en['devices.remove_failed']])
})

test('connecting a phone shows a QR code of the link, the steps and the time left', async () => {
  const rig = await opened()
  expect(rig.all('device-qr').length).toBe(0)
  rig.press('device-connect')
  await flush()
  const svg = rig.one('device-qr')
  expect(svg.getAttribute('role')).toBe('img')
  expect(svg.getAttribute('aria-label')).toBe(en['devices.qr_label'])
  const size = encode(rig.devices.link, { ecc: 'M', border: 0 }).size
  expect(svg.getAttribute('viewBox')).toBe(`-4 -4 ${String(size + 8)} ${String(size + 8)}`)
  expect(rig.text('device-scan')).toBe(en['devices.scan'])
  expect(rig.text('device-time')).toBe(en['devices.expires_in'].replace('{time}', '10:00'))
  expect(rig.all('device-connect').length).toBe(0)
})

test('the time left counts down and the section keeps the code through other repaints', async () => {
  const rig = await opened()
  rig.press('device-connect')
  await flush()
  tick(rig, 61_000)
  expect(rig.text('device-time')).toBe(en['devices.expires_in'].replace('{time}', '8:59'))
  rig.update(() => {
    rig.state.folders = []
    applyFrame(rig.state, { kind: 'prefs', prefs: rig.state.prefs })
  })
  expect(rig.all('device-qr').length).toBe(1)
})

test('an expired code is replaced by a plain message and a button for a new one', async () => {
  const rig = await opened()
  rig.press('device-connect')
  await flush()
  tick(rig, 600_000)
  expect(rig.all('device-qr').length).toBe(0)
  expect(rig.text('device-expired')).toBe(en['devices.expired'])
  expect(rig.all('device-time').length).toBe(0)
  rig.press('device-renew')
  await flush()
  expect(rig.all('device-qr').length).toBe(1)
  expect(rig.all('device-expired').length).toBe(0)
  expect(rig.calls('devices/pair').length).toBe(2)
})

test('the close button drops the code', async () => {
  const rig = await opened()
  rig.press('device-connect')
  await flush()
  rig.press('device-close')
  expect(rig.all('device-qr').length).toBe(0)
  expect(rig.all('device-connect').length).toBe(1)
})

test('a new device in a devices frame closes the code and refreshes the list', async () => {
  const rig = await opened()
  rig.press('device-connect')
  await flush()
  rig.devices.list = [device('c'.repeat(64), 'New phone'), ...rig.devices.list]
  rig.update(() => {
    applyFrame(rig.state, {
      kind: 'devices',
      devices: rig.devices.list.map((item) => ({
        id: item.id,
        name: item.name,
        platform: item.platform,
        appVersion: item.appVersion,
        createdAt: item.createdAt,
        lastSeen: item.lastSeen,
      })),
    })
  })
  await flush()
  expect(rig.all('device-qr').length).toBe(0)
  expect(names(rig)).toEqual(['New phone', 'Pixel', 'Tablet'])
})

test('a code that cannot be made shows a message and leaves no code', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'devices/pair', () => ({ status: 403, body: { code: 'forbidden' } }))
  rig.press('device-connect')
  await flush()
  expect(rig.toasts).toEqual([en['devices.pair_failed']])
  expect(rig.all('device-qr').length).toBe(0)
})

test('on a touch phone the button connects this phone by opening the pair page and shows no QR', async () => {
  const rig = await opened({ phone: true })
  expect(rig.all('device-connect').length).toBe(0)
  expect(rig.text('device-this')).toBe(en['devices.connect_this'])
  rig.press('device-this')
  await flush()
  expect(rig.navigated).toEqual([rig.devices.link])
  expect(rig.all('device-qr').length).toBe(0)
})

test('on a computer there is no connect-this-phone button', async () => {
  const rig = await opened()
  expect(rig.all('device-this').length).toBe(0)
})

test('the texts follow the language of the panel', async () => {
  const rig = await opened({ locale: 'tr' })
  expect(rig.text('device-connect')).toBe(tr['devices.connect'])
  expect(rig.text('device-hint')).toBe(tr['devices.hint'])
})

test('leaving the panel stops the countdown and the listening', async () => {
  const rig = await opened()
  rig.press('device-connect')
  await flush()
  rig.view.unmount()
  const before = rig.calls('devices').length
  rig.update(() => {
    applyFrame(rig.state, { kind: 'devices', devices: [] })
  })
  await flush()
  expect(rig.calls('devices').length).toBe(before)
})
