import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, notificationsOn, tr } from '@scherff/client'
import { flush, note, notifyRig, ulid } from './support'

afterEach(cleanup)

async function section(rig: ReturnType<typeof notifyRig>): Promise<void> {
  rig.press('ctl-open')
  await flush()
  const card = rig.all('santral-card').find((node) => node.getAttribute('data-view') === 'notifications')
  if (card === undefined) throw new Error('no notifications card')
  rig.press(card)
  await flush()
}

const card = (rig: ReturnType<typeof notifyRig>) => rig.all('santral-card').find((node) => node.getAttribute('data-view') === 'notifications')

test('the card shows whether notifications are on and how many are open', async () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2))] })
  rig.press('ctl-open')
  await flush()
  expect(card(rig)?.querySelector('[data-testid=santral-card-summary]')?.textContent).toBe(en['notify.on'])
  expect(card(rig)?.querySelector('[data-testid=santral-card-badge]')?.textContent).toBe('2')
  expect(card(rig)?.querySelector('[data-testid=santral-card-title]')?.textContent).toBe(en['notify.title'])
})

test('the section turns notifications off and on again through the preferences', async () => {
  const rig = notifyRig()
  await section(rig)
  expect(rig.one('santral-title').textContent).toBe(en['notify.title'])
  expect(rig.one('setting-label').textContent).toBe(en['notify.on'])
  expect(rig.one('setting-action').textContent).toBe(en['notify.turn_off'])
  expect(rig.one('notifications-hint').textContent).toBe(en['notify.hint'])
  rig.press('setting-notifications')
  await flush()
  expect(rig.calls('prefs').map((call) => call.body)).toEqual([{ notificationsEnabled: false }])
  expect(notificationsOn(rig.state)).toBe(false)
  expect(rig.one('setting-label').textContent).toBe(en['notify.off'])
  expect(rig.one('setting-action').textContent).toBe(en['notify.turn_on'])
  rig.press('setting-notifications')
  await flush()
  expect(rig.calls('prefs').map((call) => call.body)).toEqual([{ notificationsEnabled: false }, { notificationsEnabled: true }])
  expect(notificationsOn(rig.state)).toBe(true)
})

test('a refused change keeps the switch as it was and tells the user', async () => {
  const rig = notifyRig()
  await section(rig)
  rig.refused.prefs = true
  rig.press('setting-notifications')
  await flush()
  expect(notificationsOn(rig.state)).toBe(true)
  expect(rig.toasts).toEqual([en['chat.action_failed']])
})

test('while the switch is off the bell still counts and the card says off', async () => {
  const rig = notifyRig({ prefs: { notificationsEnabled: false }, notifications: [note(10, ulid(1))] })
  expect(rig.one('notify-badge').textContent).toBe('1')
  rig.press('ctl-open')
  await flush()
  expect(card(rig)?.querySelector('[data-testid=santral-card-summary]')?.textContent).toBe(en['notify.off'])
})

test('the section follows the Turkish catalog', async () => {
  const rig = notifyRig({ locale: 'tr' })
  await section(rig)
  expect(rig.one('santral-title').textContent).toBe(tr['notify.title'])
  expect(rig.one('setting-action').textContent).toBe(tr['notify.turn_off'])
})
