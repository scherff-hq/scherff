import { expect, test } from 'bun:test'
import { applyBoot, applyEvent, applyFrame, createState, isLiveOnly, mergeMessages, setLocale, subscribe, unreadOf } from '../src/state'
import { bootPayload, conversation, message, ulid } from './support'

const c1 = conversation(1)
const c2 = conversation(2)

function booted(): ReturnType<typeof createState> {
  const state = createState()
  applyBoot(
    state,
    bootPayload({
      conversations: [c1, c2],
      readState: [
        { conversationId: c1.id, unread: 0 },
        { conversationId: c2.id, unread: 2 },
      ],
      seq: 7,
    }),
  )
  return state
}

test('boot fills conversations, unread counts and the sequence', () => {
  const state = booted()
  expect(state.conversations.size).toBe(2)
  expect(unreadOf(state, c2.id)).toBe(2)
  expect(unreadOf(state, c1.id)).toBe(0)
  expect(state.seq).toBe(7)
})

test('messages are kept sorted by id and deduped', () => {
  const state = booted()
  mergeMessages(state, c1.id, [message(5, c1.id), message(3, c1.id)])
  mergeMessages(state, c1.id, [message(4, c1.id), message(3, c1.id)])
  expect(state.messages.get(c1.id)?.map((m) => m.id)).toEqual([ulid(3), ulid(4), ulid(5)])
})

test('message.created for another conversation bumps its unread once', () => {
  const state = booted()
  state.current = c1.id
  const event = { type: 'message.created' as const, seq: 8, at: 1, message: message(9, c2.id) }
  applyEvent(state, event)
  applyEvent(state, event)
  expect(unreadOf(state, c2.id)).toBe(3)
  expect(state.messages.get(c2.id)?.length).toBe(1)
  expect(state.seq).toBe(8)
})

test('the user own messages never count as unread', () => {
  const state = booted()
  applyEvent(state, { type: 'message.created', seq: 8, at: 1, message: message(9, c2.id, { author: { kind: 'user' } }) })
  expect(unreadOf(state, c2.id)).toBe(2)
})

test('conversation.read clears unread up to the marked message', () => {
  const state = booted()
  applyEvent(state, { type: 'message.created', seq: 8, at: 1, message: message(9, c2.id) })
  applyEvent(state, { type: 'message.created', seq: 9, at: 1, message: message(10, c2.id) })
  applyEvent(state, { type: 'conversation.read', seq: 10, at: 1, conversationId: c2.id, messageId: ulid(9) })
  expect(unreadOf(state, c2.id)).toBe(1)
  applyEvent(state, { type: 'conversation.read', seq: 11, at: 1, conversationId: c2.id, messageId: ulid(10) })
  expect(unreadOf(state, c2.id)).toBe(0)
})

test('conversation.read keeps unread when the marked message is older and the messages are not loaded', () => {
  const state = booted()
  applyBoot(state, bootPayload({ conversations: [c1, c2], readState: [{ conversationId: c2.id, unread: 2 }], lastMessages: [message(9, c2.id)], seq: 7 }))
  applyEvent(state, { type: 'conversation.read', seq: 8, at: 1, conversationId: c2.id, messageId: ulid(5) })
  expect(unreadOf(state, c2.id)).toBe(2)
  applyEvent(state, { type: 'conversation.read', seq: 9, at: 1, conversationId: c2.id, messageId: ulid(9) })
  expect(unreadOf(state, c2.id)).toBe(0)
})

test('message.updated replaces in place and message.deleted removes and lowers unread', () => {
  const state = booted()
  applyEvent(state, { type: 'message.created', seq: 8, at: 1, message: message(9, c2.id) })
  applyEvent(state, { type: 'message.updated', seq: 9, at: 1, message: message(9, c2.id, { editedAt: 5 }) })
  expect(state.messages.get(c2.id)?.[0]?.editedAt).toBe(5)
  expect(unreadOf(state, c2.id)).toBe(3)
  applyEvent(state, { type: 'message.deleted', seq: 10, at: 1, id: ulid(9), conversationId: c2.id })
  expect(state.messages.get(c2.id)).toEqual([])
  expect(unreadOf(state, c2.id)).toBe(2)
})

test('conversation events and the dashboard update the state', () => {
  const state = booted()
  const opened = conversation(3)
  applyEvent(state, { type: 'conversation.opened', seq: 8, at: 1, conversation: opened })
  applyEvent(state, { type: 'conversation.closed', seq: 9, at: 1, conversation: { ...opened, status: 'closed' } })
  expect(state.conversations.get(opened.id)?.status).toBe('closed')
  const dashboard = bootPayload().dashboard
  applyEvent(state, { type: 'dashboard.updated', seq: 10, at: 1, state: dashboard })
  expect(state.dashboard).toBe(dashboard)
})

test('prefs and folders frames replace the stored values and the user locale wins', () => {
  const state = booted()
  const prefs = { liveOnly: true, liveOnlyFolders: { f1: false }, pinned: [], locale: 'tr' as const }
  applyFrame(state, { kind: 'prefs', prefs })
  expect(state.prefs).toEqual(prefs)
  expect(state.locale).toBe('tr')
  applyFrame(state, { kind: 'folders', folders: [{ id: 'f1', name: 'A', parentId: null }], placements: [] })
  expect(state.folders.length).toBe(1)
  setLocale(state, 'en')
  expect(state.locale).toBe('en')
})

test('live only uses the shared rule: a folder set to show all beats the global switch', () => {
  const state = booted()
  applyFrame(state, { kind: 'prefs', prefs: { liveOnly: true, liveOnlyFolders: { f1: false }, pinned: [] } })
  applyFrame(state, {
    kind: 'folders',
    folders: [
      { id: 'f1', name: 'A', parentId: null },
      { id: 'f2', name: 'B', parentId: 'f1' },
    ],
    placements: [],
  })
  expect(isLiveOnly(state, 'f2')).toBe(false)
  expect(isLiveOnly(state, null)).toBe(true)
})

test('listeners hear every change and can unsubscribe', () => {
  const state = booted()
  let heard = 0
  const stop = subscribe(state, () => {
    heard += 1
  })
  applyEvent(state, { type: 'message.created', seq: 8, at: 1, message: message(9, c2.id) })
  stop()
  applyEvent(state, { type: 'message.created', seq: 9, at: 1, message: message(10, c2.id) })
  expect(heard).toBe(1)
})

test('a second boot resets conversations but keeps the open conversation and drafts', () => {
  const state = booted()
  state.current = c1.id
  state.drafts.set(c1.id, 'hello')
  applyBoot(state, bootPayload({ conversations: [c1], seq: 20 }))
  expect(state.conversations.size).toBe(1)
  expect(state.current).toBe(c1.id)
  expect(state.drafts.get(c1.id)).toBe('hello')
  expect(state.seq).toBe(20)
})
