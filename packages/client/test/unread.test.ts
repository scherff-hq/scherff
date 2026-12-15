import { expect, test } from 'bun:test'
import { applyBoot, applyEvent, createCollapsed, createHistory, createState, listTree, sendReadMark, totalUnread, unreadIn, unreadOf } from '../src/index'
import type { ApiClient } from '../src/index'
import { bootPayload, conversation, message, ulid } from './support'

function rig(prefs: { liveOnly: boolean; liveOnlyFolders: Record<string, boolean> }) {
  const state = createState()
  applyBoot(
    state,
    bootPayload({
      conversations: [conversation(1, { title: 'Running' }), conversation(2, { title: 'Idle' })],
      readState: [
        { conversationId: ulid(1), unread: 1 },
        { conversationId: ulid(2), unread: 2 },
      ],
      dashboard: { mode: 'normal', mirror: 'off', sessions: [{ conversationId: ulid(1) }], machines: [], quota: {} } as never,
      prefs: { ...prefs, pinned: [] },
      folders: [{ id: 'ocr', name: 'ocr check', parentId: null }],
      placements: [
        { conversationId: ulid(1), folderId: 'ocr', order: 0 },
        { conversationId: ulid(2), folderId: 'ocr', order: 1 },
      ],
    }),
  )
  return state
}

test('unread of conversations the live-only filter hides is not counted anywhere', () => {
  const state = rig({ liveOnly: false, liveOnlyFolders: { ocr: true } })
  expect(totalUnread(state)).toBe(1)
  expect(unreadIn(state, 'ocr')).toBe(1)
})

test('the global live-only tab counts only the live conversations', () => {
  const state = rig({ liveOnly: true, liveOnlyFolders: {} })
  expect(totalUnread(state)).toBe(1)
  expect(unreadIn(state, 'ocr')).toBe(1)
})

test('without live-only every unread conversation counts', () => {
  const state = rig({ liveOnly: false, liveOnlyFolders: {} })
  expect(totalUnread(state)).toBe(3)
  expect(unreadIn(state, 'ocr')).toBe(3)
})

test('the plugin group badge skips hidden conversations too', () => {
  const state = createState()
  applyBoot(
    state,
    bootPayload({
      conversations: [
        conversation(1, { kind: 'plugin', plugin: 'tools', status: 'open' }),
        conversation(2, { kind: 'plugin', plugin: 'tools', status: 'closed' }),
      ],
      readState: [
        { conversationId: ulid(1), unread: 1 },
        { conversationId: ulid(2), unread: 4 },
      ],
      prefs: { liveOnly: true, liveOnlyFolders: {}, pinned: [] },
    }),
  )
  const group = listTree(state, '', createCollapsed(undefined)).find((node) => node.kind === 'plugin')
  expect(group?.kind === 'plugin' ? group.unread : -1).toBe(1)
})

test('a read mark clears the badge at once, before the hub answers', async () => {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  applyEvent(state, { type: 'message.created', seq: 1, at: 1, message: message(1, ulid(1)) })
  expect(unreadOf(state, ulid(1))).toBe(1)
  let answer = (): void => undefined
  const api = {
    intent: () =>
      new Promise((resolve) => {
        answer = () => {
          resolve({ ok: true })
        }
      }),
  } as unknown as ApiClient
  const sent = sendReadMark(createHistory(), state, api, ulid(1), ulid(1))
  expect(unreadOf(state, ulid(1))).toBe(0)
  answer()
  await sent
  expect(unreadOf(state, ulid(1))).toBe(0)
})

test('a refused read mark brings the badge back', async () => {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  applyEvent(state, { type: 'message.created', seq: 1, at: 1, message: message(1, ulid(1)) })
  const api = { intent: () => Promise.resolve({ ok: false }) } as unknown as ApiClient
  await sendReadMark(createHistory(), state, api, ulid(1), ulid(1))
  expect(unreadOf(state, ulid(1))).toBe(1)
})
