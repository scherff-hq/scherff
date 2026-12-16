import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { applyFrame, en, tr } from '@scherff/client'
import { message } from '@scherff/sdk/testing'
import { controlRig } from '../control/support'
import { flush, note, notifyRig, ulid } from './support'

afterEach(cleanup)

test('the bell shows how many notifications are open and nothing when there are none', () => {
  const empty = notifyRig()
  expect(empty.all('notify-badge')).toHaveLength(0)
  expect(empty.one('notify-bell').getAttribute('aria-label')).toBe(en['notify.open'])
  cleanup()
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(1))] })
  expect(rig.one('notify-badge').textContent).toBe('2')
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

test('a pushed urgent notice appears in the list while it is open', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1))] })
  rig.press('notify-bell')
  expect(rig.all('notify-urgent')).toHaveLength(0)
  rig.update(() => {
    applyFrame(rig.state, {
      kind: 'event',
      event: { type: 'message.created', message: { ...message(11, ulid(3)), author: { kind: 'system' }, notify: true }, seq: 1, at: 1 },
    })
    applyFrame(rig.state, { kind: 'notification', notification: note(11, ulid(3), { kind: 'control_urgent', preview: 'Job finished' }) })
  })
  expect(rig.one('notify-urgent').textContent).toContain('Job finished')
})

test('an open list follows a conversation being read without being closed', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2))] })
  rig.press('notify-bell')
  expect(rig.all('notify-row')).toHaveLength(2)
  rig.update(() => {
    applyFrame(rig.state, { kind: 'event', event: { type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10), seq: 1, at: 1 } })
  })
  expect(rig.all('notify-row')).toHaveLength(1)
})

test('the mark-all button shows only while something is unread and is labelled for assistive tech', () => {
  const empty = notifyRig()
  empty.press('notify-bell')
  expect(empty.all('notify-read-all')).toHaveLength(0)
  cleanup()
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2))] })
  rig.press('notify-bell')
  expect(rig.one('notify-read-all').getAttribute('aria-label')).toBe(en['notify.read_all'])
  expect(rig.one('notify-read-all').textContent).toBe(en['notify.read_all'])
  cleanup()
  const turkish = notifyRig({ notifications: [note(10, ulid(1))], locale: 'tr' })
  turkish.press('notify-bell')
  expect(turkish.one('notify-read-all').getAttribute('aria-label')).toBe(tr['notify.read_all'])
})

test('pressing mark all as read sends one batch, empties the list and the bell, and hides the button', async () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(1))] })
  rig.press('notify-bell')
  rig.press('notify-read-all')
  expect(rig.all('notify-badge')).toHaveLength(0)
  expect(rig.all('notify-row')).toHaveLength(0)
  expect(rig.all('notify-read-all')).toHaveLength(0)
  await flush()
  expect(rig.calls('intent')).toHaveLength(1)
  expect(rig.calls('intent')[0]?.body).toEqual({
    type: 'readMarkMany',
    marks: [
      { conversationId: ulid(1), messageId: ulid(12) },
      { conversationId: ulid(2), messageId: ulid(11) },
    ],
  })
  expect(rig.all('toast')).toHaveLength(0)
})

test('a failed mark all as read brings the rows and the count back and shows the error', async () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2))] })
  rig.refused.intent = true
  rig.press('notify-bell')
  rig.press('notify-read-all')
  await flush()
  expect(rig.one('notify-badge').textContent).toBe('2')
  expect(rig.all('notify-row')).toHaveLength(2)
  expect(rig.all('notify-read-all')).toHaveLength(1)
  expect(rig.all('toast').map((node) => node.textContent)).toEqual([en['list.failed']])
})

test('another device marking everything read empties the open list and hides the button live', () => {
  const rig = notifyRig({ notifications: [note(10, ulid(1)), note(11, ulid(2))] })
  rig.press('notify-bell')
  expect(rig.all('notify-row')).toHaveLength(2)
  rig.update(() => {
    applyFrame(rig.state, { kind: 'event', event: { type: 'conversation.read', seq: 1, at: 1, conversationId: ulid(1), messageId: ulid(10) } })
    applyFrame(rig.state, { kind: 'event', event: { type: 'conversation.read', seq: 2, at: 1, conversationId: ulid(2), messageId: ulid(11) } })
  })
  expect(rig.all('notify-row')).toHaveLength(0)
  expect(rig.all('notify-read-all')).toHaveLength(0)
  expect(rig.all('notify-badge')).toHaveLength(0)
  expect(rig.one('notify-empty').textContent).toBe(en['notify.empty'])
})
