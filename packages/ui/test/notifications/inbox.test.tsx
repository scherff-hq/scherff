import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { applyFrame, en, tr } from '@scherff/client'
import { controlRig } from '../control/support'
import { flush, note, notifyRig, ulid } from './support'

afterEach(cleanup)

test('the bell shows how many notifications are open and nothing when there are none', () => {
  const empty = notifyRig()
  expect(empty.all('notify-badge')).toHaveLength(0)
  expect(empty.one('notify-bell').getAttribute('aria-label')).toBe(en['notify.open'])
  cleanup()
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(1))] })
  expect(rig.one('notify-badge').textContent).toBe('3')
})

test('reading a conversation lowers the count and a pushed notification raises it', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1))], readState: [{ conversationId: ulid(1), unread: 1 }] })
  expect(rig.one('notify-badge').textContent).toBe('1')
  rig.update(() => {
    applyFrame(rig.state, { kind: 'notification', notification: note(11, ulid(2)) })
  })
  expect(rig.one('notify-badge').textContent).toBe('2')
  rig.update(() => {
    applyFrame(rig.state, { kind: 'event', event: { type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10), seq: 1, at: 1 } })
  })
  expect(rig.one('notify-badge').textContent).toBe('1')
})

test('the list shows the conversation name and the preview, newest conversation first, with a count for several', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(1))] })
  expect(rig.all('notify-inbox')).toHaveLength(0)
  rig.press('notify-bell')
  const rows = rig.all('notify-row')
  expect(rows.map((row) => row.querySelector('[data-testid=notify-row-title]')?.textContent ?? '')).toEqual(['Demo', 'Ocr'])
  expect(rows.map((row) => row.querySelector('[data-testid=notify-row-preview]')?.textContent ?? '')).toEqual(['Preview 12', 'Preview 11'])
  expect(rows[0]?.querySelector('[data-testid=notify-row-count]')?.textContent).toBe(en['notify.count'].replace('{count}', '2'))
  expect(rows[1]?.querySelectorAll('[data-testid=notify-row-count]')).toHaveLength(0)
  expect(rig.one('notify-title').textContent).toBe(en['notify.title'])
})

test('urgent control cards are on top of the replies', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(3), { kind: 'control_urgent', preview: 'Trust this folder?' })] })
  rig.press('notify-bell')
  const area = rig.one('notify-inbox')
  const order = [...area.querySelectorAll('[data-testid=notify-urgent],[data-testid=notify-row]')].map((node) => node.getAttribute('data-testid'))
  expect(order).toEqual(['notify-urgent', 'notify-row'])
  expect(rig.one('notify-urgent').textContent).toContain('Trust this folder?')
  expect(rig.one('notify-urgent-label').textContent).toBe(en['notify.urgent'])
})

test('a reply row opens that conversation and closes the list', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(2))] })
  rig.press('notify-bell')
  rig.press('notify-row')
  expect(rig.state.current).toBe(ulid(2))
  expect(rig.all('notify-inbox')).toHaveLength(0)
})

test('an urgent card closes the list and opens the Santral', async () => {
  const rig = notifyRig({ notifications: [note(11, ulid(3), { kind: 'control_urgent' })] })
  rig.press('notify-bell')
  rig.press('notify-urgent')
  await flush()
  expect(rig.all('notify-inbox')).toHaveLength(0)
  expect(rig.all('santral')).toHaveLength(1)
})

test('an empty list says so and the close button and the backdrop close it', () => {
  const rig = notifyRig()
  rig.press('notify-bell')
  expect(rig.one('notify-empty').textContent).toBe(en['notify.empty'])
  rig.press('notify-close')
  expect(rig.all('notify-inbox')).toHaveLength(0)
  rig.press('notify-bell')
  rig.mouseDown('notify-backdrop')
  expect(rig.all('notify-inbox')).toHaveLength(0)
})

test('notifications in a muted folder are left out', () => {
  const rig = notifyRig({
    notifications: [note(10, ulid(1)), note(11, ulid(2))],
    folders: [{ id: 'quiet', name: 'Quiet', parentId: null, muted: true }],
    placements: [{ conversationId: ulid(1), folderId: 'quiet', order: 0 }],
  })
  expect(rig.one('notify-badge').textContent).toBe('1')
  rig.press('notify-bell')
  expect(rig.all('notify-row')).toHaveLength(1)
})

test('the texts follow the Turkish catalog', () => {
  const rig = notifyRig({ locale: 'tr', notifications: [note(10, ulid(1)), note(12, ulid(1))] })
  rig.press('notify-bell')
  expect(rig.one('notify-title').textContent).toBe(tr['notify.title'])
  expect(rig.one('notify-row-count').textContent).toBe(tr['notify.count'].replace('{count}', '2'))
})

test('the list still fills while the switch is off', () => {
  const rig = notifyRig({ prefs: { notificationsEnabled: false }, notifications: [note(10, ulid(1))] })
  expect(rig.one('notify-badge').textContent).toBe('1')
})

test('the list header has the bell next to the Santral button', async () => {
  const rig = await controlRig({ sidebar: true, open: false })
  const head = rig.one('lhead')
  const order = [...head.querySelectorAll('[data-testid=notify-bell],[data-testid=ctl-open]')].map((node) => node.getAttribute('data-testid'))
  expect(order).toEqual(['notify-bell', 'ctl-open'])
})
