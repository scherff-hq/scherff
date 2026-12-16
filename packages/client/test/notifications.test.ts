import { expect, test } from 'bun:test'
import {
  ApiFailure,
  applyBoot,
  applyFrame,
  createState,
  markNotificationsRead,
  notificationCount,
  notificationMarks,
  notificationView,
  notificationsOn,
  setNotificationsEnabled,
  subscribe,
} from '../src/index'
import type { ApiClient, Notification } from '../src/index'
import { bootPayload, conversation, ulid } from './support'

function note(n: number, conversationId: string, extra: Partial<Notification> = {}): Notification {
  return {
    id: ulid(n),
    kind: 'reply',
    conversationId,
    folderId: null,
    messageId: ulid(n),
    title: `stored ${String(n)}`,
    preview: `preview ${String(n)}`,
    createdAt: n,
    ...extra,
  }
}

function rig(notifications: Notification[], extra: Parameters<typeof bootPayload>[0] = {}) {
  const state = createState()
  applyBoot(
    state,
    bootPayload({
      conversations: [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Ocr' }), conversation(3, { title: 'Santral', kind: 'control' })],
      readState: [],
      notifications,
      ...extra,
    }),
  )
  return state
}

test('boot fills the list and a pushed frame adds one without duplicating it', () => {
  const state = rig([note(10, ulid(1))])
  applyFrame(state, { kind: 'notification', notification: note(11, ulid(2)) })
  applyFrame(state, { kind: 'notification', notification: note(11, ulid(2)) })
  expect(state.notifications.map((item) => item.id)).toEqual([ulid(10), ulid(11)])
})

test('a notification is open until its conversation is read past its message', () => {
  const state = rig([note(10, ulid(1)), note(20, ulid(1))], { readState: [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 1 }] })
  expect(notificationCount(state)).toBe(1)
  applyFrame(state, { kind: 'event', event: { type: 'conversation.read', conversationId: ulid(1), messageId: ulid(20), seq: 1, at: 1 } })
  expect(notificationCount(state)).toBe(0)
})

test('replies are grouped by conversation with the newest preview, newest conversation first, and the live title', () => {
  const state = rig([note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(1))])
  const { groups } = notificationView(state)
  expect(groups.map((group) => [group.conversationId, group.title, group.preview, group.count, group.at])).toEqual([
    [ulid(1), 'Demo', 'preview 12', 2, 12],
    [ulid(2), 'Ocr', 'preview 11', 1, 11],
  ])
})

test('urgent control cards come separately, newest first, and replies in a folder muted afterwards drop out', () => {
  const state = rig(
    [note(10, ulid(3), { kind: 'control_urgent' }), note(11, ulid(1), { folderId: 'quiet' }), note(12, ulid(3), { kind: 'control_urgent' }), note(13, ulid(2))],
    {
      folders: [{ id: 'quiet', name: 'Quiet', parentId: null, muted: true }],
      placements: [{ conversationId: ulid(1), folderId: 'quiet', order: 0 }],
    },
  )
  const view = notificationView(state)
  expect(view.urgent.map((item) => item.messageId)).toEqual([ulid(12), ulid(10)])
  expect(view.groups.map((group) => group.conversationId)).toEqual([ulid(2)])
  expect(notificationCount(state)).toBe(3)
})

test('notifications of conversations that no longer exist are not shown', () => {
  const state = rig([note(10, ulid(9))])
  expect(notificationCount(state)).toBe(0)
})

test('the switch is on unless the preferences turn it off', () => {
  expect(notificationsOn(rig([]))).toBe(true)
  const off = rig([], { prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], notificationsEnabled: false } })
  expect(notificationsOn(off)).toBe(false)
})

test('changing the switch updates the preferences and tells the listeners', () => {
  const state = rig([])
  let heard = 0
  subscribe(state, () => {
    heard += 1
  })
  setNotificationsEnabled(state, false)
  expect(notificationsOn(state)).toBe(false)
  expect(heard).toBe(1)
  applyFrame(state, { kind: 'prefs', prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], notificationsEnabled: true } })
  expect(notificationsOn(state)).toBe(true)
})

test('the count equals the rows the list shows: urgent cards plus one per replying conversation', () => {
  const state = rig([
    note(10, ulid(1)),
    note(11, ulid(2)),
    note(12, ulid(1)),
    note(13, ulid(3), { kind: 'control_urgent' }),
    note(14, ulid(3), { kind: 'control_urgent' }),
  ])
  const view = notificationView(state)
  expect(notificationCount(state)).toBe(view.urgent.length + view.groups.length)
  expect(notificationCount(state)).toBe(4)
})

function apiFor(result: { ok: boolean }, fail = false) {
  const sent: unknown[] = []
  const api = {
    intent: (request: unknown) => {
      sent.push(request)
      return fail ? Promise.reject(new ApiFailure(500, 'internal')) : Promise.resolve(result)
    },
  }
  return { api: api as unknown as ApiClient, sent }
}

test('marking all as read sends one batch with the newest message of each conversation and drops the count at once', async () => {
  const state = rig([note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(1)), note(13, ulid(3), { kind: 'control_urgent' })], {
    readState: [{ conversationId: ulid(1), unread: 2 }],
  })
  const { api, sent } = apiFor({ ok: true })
  expect(notificationMarks(state)).toEqual([
    { conversationId: ulid(1), messageId: ulid(12) },
    { conversationId: ulid(2), messageId: ulid(11) },
    { conversationId: ulid(3), messageId: ulid(13) },
  ])
  const pending = markNotificationsRead(state, api)
  expect(notificationCount(state)).toBe(0)
  expect(await pending).toBe(true)
  expect(sent).toEqual([
    {
      type: 'readMarkMany',
      marks: [
        { conversationId: ulid(1), messageId: ulid(12) },
        { conversationId: ulid(2), messageId: ulid(11) },
        { conversationId: ulid(3), messageId: ulid(13) },
      ],
    },
  ])
  expect(state.readState.get(ulid(1))?.unread).toBe(0)
})

test('a refused or failed mark-all restores the count and does nothing when the list is empty', async () => {
  const state = rig([note(10, ulid(1)), note(11, ulid(2))], { readState: [{ conversationId: ulid(1), unread: 1 }] })
  expect(await markNotificationsRead(state, apiFor({ ok: false }).api)).toBe(false)
  expect(notificationCount(state)).toBe(2)
  expect(state.readState.get(ulid(1))?.unread).toBe(1)
  expect(await markNotificationsRead(state, apiFor({ ok: true }, true).api)).toBe(false)
  expect(notificationCount(state)).toBe(2)
  const empty = apiFor({ ok: true })
  expect(await markNotificationsRead(rig([]), empty.api)).toBe(true)
  expect(empty.sent).toEqual([])
})

test('conversation.read events from another device clear each conversation they name', () => {
  const state = rig([note(10, ulid(1)), note(11, ulid(2)), note(12, ulid(3), { kind: 'control_urgent' })])
  let emits = 0
  subscribe(state, () => {
    emits += 1
  })
  applyFrame(state, { kind: 'event', event: { type: 'conversation.read', seq: 1, at: 1, conversationId: ulid(1), messageId: ulid(10) } })
  applyFrame(state, { kind: 'event', event: { type: 'conversation.read', seq: 2, at: 1, conversationId: ulid(2), messageId: ulid(11) } })
  expect(emits).toBe(2)
  expect(notificationView(state).urgent.map((item) => item.id)).toEqual([ulid(12)])
  expect(notificationCount(state)).toBe(1)
})

test('more than 2000 conversations are sent in chunks of at most 2000 marks', async () => {
  const notes = Array.from({ length: 4500 }, (_, i) => note(i + 1, ulid(i + 1)))
  const state = rig(notes, { conversations: notes.map((item, i) => conversation(i + 1, { title: `c${String(i)}` })) })
  const { api, sent } = apiFor({ ok: true })
  expect(await markNotificationsRead(state, api)).toBe(true)
  expect((sent as { marks: unknown[] }[]).map((request) => request.marks.length)).toEqual([2000, 2000, 500])
})
