import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import { message } from '../../../client/test/support'
import { folder, must } from '../list/support'
import { controlRig, dashboard, flush, session, ulid } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const CONTROL = ulid(2)
const ask = { id: 'act1', label: { text: 'Trust' }, action: { type: 'message.dismiss' as const, messageId: ulid(20) } }

const views = (rig: Awaited<ReturnType<typeof controlRig>>): (string | null)[] => rig.all('santral-card').map((card) => card.getAttribute('data-view'))
const summary = (rig: Awaited<ReturnType<typeof controlRig>>, view: string): string | undefined =>
  rig.by('santral-card', 'view', view)?.querySelector('[data-testid=santral-card-summary]')?.textContent

test('the santral opens on the cards in the approved order with the action buttons above them', async () => {
  const rig = await controlRig()
  expect(views(rig)).toEqual(['devices', 'quota', 'sessions', 'alarms', 'jobs', 'notifications', 'settings'])
  expect(rig.all('ctl-new').length).toBe(1)
  expect(rig.all('ctl-resume').length).toBe(1)
  expect(rig.all('ctl-repo').length).toBe(1)
  expect(rig.all('santral-back').length).toBe(0)
  expect(rig.one('santral-title').textContent).toBe(en['control.title'])
  expect(rig.all('quota').length + rig.all('settings').length + rig.all('sessions').length + rig.all('devices').length).toBe(0)
})

test('the hidden groups card appears only while a group is hidden and goes when none is left', async () => {
  const rig = await controlRig({ folders: [folder('f1', 'Work', { hidden: true }), folder('f2', 'Lab', { hidden: true })] })
  expect(views(rig)).toEqual(['devices', 'quota', 'sessions', 'alarms', 'jobs', 'notifications', 'settings', 'hidden'])
  expect(summary(rig, 'hidden')).toBe(en['control.hidden_summary'].replace('{count}', '2'))
  await rig.show('hidden')
  expect(rig.all('hidden-group').length).toBe(2)
  rig.fake.on('POST', 'folders/update', (call) => ({ body: { folder: { id: 'f1', name: 'Work', parentId: null, ...(call.body as object) } } }))
  rig.press(must(rig.all('hidden-show')[0]))
  await flush()
  expect(rig.calls('folders/update').map((call) => call.body)).toEqual([{ id: 'f1', hidden: false }])
})

test('each summary counts the real data', async () => {
  const rig = await controlRig({
    dashboard: dashboard({
      sessions: [session(1), session(3, { status: 'busy' }), session(4, { status: 'busy' })],
      quota: { claude: { level: 'warn', max: 62.4 } },
    }),
    devices: [
      { id: 'a'.repeat(64), name: 'Pixel', platform: 'android', appVersion: '1', createdAt: 1, lastSeen: 1, current: false },
      { id: 'b'.repeat(64), name: 'Tab', platform: 'android', appVersion: '1', createdAt: 1, lastSeen: 1, current: false },
    ],
  })
  await flush()
  expect(summary(rig, 'devices')).toBe(en['control.devices_count'].replace('{count}', '2'))
  expect(rig.by('santral-card', 'view', 'devices')?.querySelectorAll('[data-testid=santral-card-badge]').length).toBe(0)
  expect(summary(rig, 'quota')).toBe(en['control.quota_summary'].replace('{accounts}', '4'))
  expect(rig.by('santral-card', 'view', 'quota')?.querySelector('[data-testid=santral-card-badge]')?.textContent).toBe('62%')
  expect(summary(rig, 'sessions')).toBe(en['control.sessions_summary'].replace('{count}', '3').replace('{busy}', '2'))
  expect(summary(rig, 'settings')).toBe([en['control.mode_desk'], en['control.mirror_summary'], 'English'].join(' · '))
})

test('the sessions summary leaves out sessions whose machine is off', async () => {
  const rig = await controlRig({
    dashboard: dashboard({ sessions: [session(1, { status: 'busy' }), session(2, { status: 'ended', offline: true, actions: [] })] }),
  })
  expect(summary(rig, 'sessions')).toBe(en['control.sessions_summary'].replace('{count}', '1').replace('{busy}', '1'))
})

test('the summaries follow the Turkish catalog', async () => {
  const rig = await controlRig({ locale: 'tr' })
  expect(summary(rig, 'sessions')).toBe(tr['control.sessions_summary'].replace('{count}', '1').replace('{busy}', '0'))
  expect(summary(rig, 'settings')).toContain('Türkçe')
  expect(rig.by('santral-card', 'view', 'quota')?.querySelector('[data-testid=santral-card-title]')?.textContent).toBe(tr['control.quota_heading'])
})

test('with no devices the card says so and without a quota reading it shows zero', async () => {
  const rig = await controlRig({ dashboard: dashboard({ quota: {} }), devices: [] })
  await flush()
  expect(summary(rig, 'devices')).toBe(en['devices.empty'])
  expect(rig.by('santral-card', 'view', 'devices')?.querySelectorAll('[data-testid=santral-card-badge]').length).toBe(0)
  expect(rig.by('santral-card', 'view', 'quota')?.querySelector('[data-testid=santral-card-badge]')?.textContent).toBe('0%')
})

test('every card opens its section, the title and back arrow follow, and back returns to the cards', async () => {
  const rig = await controlRig({ folders: [folder('f1', 'Work', { hidden: true })] })
  const testIds = {
    devices: 'devices',
    quota: 'quota',
    sessions: 'sessions',
    alarms: 'alarms',
    jobs: 'jobs',
    notifications: 'notifications',
    settings: 'settings',
    hidden: 'hidden-groups',
  } as const
  const titles = {
    devices: en['devices.heading'],
    quota: en['control.quota_heading'],
    sessions: en['control.sessions'],
    alarms: en['control.alarms'],
    jobs: en['control.jobs'],
    notifications: en['notify.title'],
    settings: en['control.settings'],
    hidden: en['control.hidden_groups'],
  }
  for (const view of ['devices', 'quota', 'sessions', 'alarms', 'jobs', 'notifications', 'settings', 'hidden'] as const) {
    rig.press(must(rig.by('santral-card', 'view', view)))
    await flush()
    expect(rig.all(testIds[view]).length).toBe(1)
    expect(rig.one('santral-title').textContent).toBe(titles[view])
    expect(rig.all('santral-card').length).toBe(0)
    expect(rig.all('ctl-new').length).toBe(0)
    rig.press('santral-back')
    expect(rig.all(testIds[view]).length).toBe(0)
    expect(rig.all('santral-card').length).toBe(8)
    expect(rig.one('santral-title').textContent).toBe(en['control.title'])
  }
})

test('the quota section keeps the machines, usage bars and provider login', async () => {
  const rig = await controlRig({ section: 'quota' })
  expect(rig.all('machine').length).toBe(3)
  expect(rig.all('usage-bar').length).toBeGreaterThan(0)
  expect(rig.all('account').length).toBe(4)
})

test('the settings section keeps every setting and both sign out buttons at the bottom', async () => {
  const rig = await controlRig({ section: 'settings', dashboard: dashboard({ sync: true }) })
  const wanted = ['setting-mode', 'setting-mirror', 'setting-sync', 'setting-language', 'setting-voice-toggle', 'ctl-logout', 'ctl-logout-all']
  const found = [...rig.one('settings').querySelectorAll('[data-testid]')].map((node) => node.getAttribute('data-testid') ?? '')
  expect(found.filter((id) => wanted.includes(id))).toEqual(wanted)
})

test('the devices section keeps the list, the connect button and removing', async () => {
  const rig = await controlRig({
    section: 'devices',
    devices: [{ id: 'a'.repeat(64), name: 'Pixel', platform: 'android', appVersion: '1', createdAt: 1, lastSeen: 1, current: false }],
  })
  expect(rig.all('device').length).toBe(1)
  expect(rig.all('device-remove').length).toBe(1)
  rig.press('device-connect')
  await flush()
  expect(rig.all('device-pair').length).toBe(1)
})

test('the pending strip counts the messages and opens them in a list with the back arrow', async () => {
  const rig = await controlRig({ history: [message(10, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })] })
  await flush()
  expect(rig.text('santral-pending-text')).toBe(en['control.pending'].replace('{count}', '1'))
  expect(rig.all('feed').length).toBe(0)
  rig.press('santral-pending')
  await flush()
  expect(rig.all('feed-item').length).toBe(1)
  expect(rig.one('santral-title').textContent).toBe(en['control.messages'])
  expect(rig.all('santral-card').length).toBe(0)
  rig.press('santral-back')
  expect(rig.all('santral-card').length).toBe(7)
  expect(rig.all('santral-pending').length).toBe(1)
})

test('no strip shows without messages that need action', async () => {
  const rig = await controlRig()
  await flush()
  expect(rig.all('santral-pending').length).toBe(0)
})

test('escape and the close button leave the santral from a section, and it reopens on the cards', async () => {
  const rig = await controlRig({ section: 'settings' })
  act(() => {
    rig.one('santral').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  expect(rig.all('santral').length).toBe(0)
  rig.press('ctl-open')
  await flush()
  expect(rig.all('santral-card').length).toBe(7)
  await rig.show('quota')
  rig.press('santral-close')
  expect(rig.all('santral').length).toBe(0)
})

test('the cards wrap into two columns on a phone and three on a wide screen', async () => {
  const wide = await controlRig({ width: 1280 })
  const basis = (rig: typeof wide): string => getComputedStyle(must(rig.all('santral-card')[0])).flexBasis
  const wideBasis = basis(wide)
  cleanup()
  const narrow = await controlRig({ width: 390 })
  expect(wideBasis).toBe('29%')
  expect(basis(narrow)).toBe('46%')
})
