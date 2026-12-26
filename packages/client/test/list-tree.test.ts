import { expect, test } from 'bun:test'
import {
  applyBoot,
  applyEvent,
  createCollapsed,
  pinnedList,
  createState,
  inFolder,
  listTime,
  listTree,
  rowPartsOf,
  tabOf,
  totalUnread,
  unreadIn,
} from '../src/index'
import type { ListNode } from '../src/index'
import { bootPayload, conversation, message, ulid } from './support'

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0)

function folder(id: string, extra: Partial<{ name: string; parentId: string | null; muted: boolean; hidden: boolean }> = {}) {
  return { id, name: extra.name ?? id, parentId: extra.parentId ?? null, ...extra }
}

function sample() {
  const state = createState()
  applyBoot(
    state,
    bootPayload({
      conversations: [
        conversation(1, { title: 'Pinned one', updatedAt: 5 }),
        conversation(2, { title: 'In work', updatedAt: 4 }),
        conversation(3, { title: 'In sub', updatedAt: 3 }),
        conversation(4, { title: 'Loose', updatedAt: 2 }),
        conversation(5, { kind: 'plugin', plugin: 'tools', title: 'Plugin chat', updatedAt: 1 }),
        conversation(9, { kind: 'control', title: 'Control' }),
      ],
      readState: [{ conversationId: ulid(2), unread: 3 }],
      prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [ulid(1)] },
      folders: [folder('work'), folder('sub', { parentId: 'work' })],
      placements: [
        { conversationId: ulid(2), folderId: 'work', order: 0 },
        { conversationId: ulid(3), folderId: 'sub', order: 0 },
      ],
    }),
  )
  return state
}

const none = createCollapsed(undefined)

function row(state: ReturnType<typeof createState>, n: number) {
  const found = state.conversations.get(ulid(n))
  if (found === undefined) throw new Error('missing conversation')
  return rowPartsOf(state, found, NOW)
}

function shape(nodes: ListNode[]): unknown[] {
  return nodes.map((node) => {
    if (node.kind === 'section') return `section:${node.id}`
    if (node.kind === 'conversation') return node.conversation.title
    if (node.kind === 'empty') return node.text
    if (node.kind === 'plugin') return [`plugin:${node.plugin}:${String(node.closed)}`, node.conversations.map((item) => item.title)]
    return [`folder:${node.folder.id}:${String(node.closed)}`, ...shape(node.children)]
  })
}

test('the tree lists pinned, folders with their children, loose conversations and plugin groups last in the panel order', () => {
  expect(shape(listTree(sample(), '', none))).toEqual([
    'section:pinned',
    'Pinned one',
    ['folder:work:false', ['folder:sub:false', 'In sub'], 'In work'],
    'section:ungrouped',
    'Loose',
    ['plugin:tools:false', ['Plugin chat']],
  ])
})

test('a collapsed folder keeps its row but has no children, and a search ignores collapsing', () => {
  const state = sample()
  const collapsed = createCollapsed(undefined)
  collapsed.toggle(tabOf(state), 'work')
  collapsed.toggle(tabOf(state), 'plugin:tools')
  expect(shape(listTree(state, '', collapsed)).slice(2)).toEqual([['folder:work:true'], 'section:ungrouped', 'Loose', ['plugin:tools:true', []]])
  expect(shape(listTree(state, 'sub', collapsed))).toEqual([['folder:work:false', ['folder:sub:false', 'In sub']]])
})

test('a search with no match shows the no results text and an empty hub shows the empty text', () => {
  expect(shape(listTree(sample(), 'zzz', none))).toEqual(['list.no_results'])
  expect(shape(listTree(createState(), '', none))).toEqual(['section:ungrouped', 'list.empty'])
})

test('live only keeps folders that hold a live conversation', () => {
  const state = sample()
  state.prefs = { ...state.prefs, liveOnly: true }
  expect(shape(listTree(state, '', none))).toEqual([['plugin:tools:false', ['Plugin chat']]])
})

test('a live only folder without a live conversation stays listed with its newest conversation while the list shows all', () => {
  const state = sample()
  state.conversations.set(ulid(6), conversation(6, { title: 'Older work', updatedAt: 1 }))
  state.placements = [...state.placements, { conversationId: ulid(6), folderId: 'work', order: -1 }]
  state.folders = [...state.folders, folder('bare')]
  state.prefs = { ...state.prefs, liveOnlyFolders: { work: true, bare: true } }
  const tree = shape(listTree(state, '', none))
  expect(tree).toContainEqual(['folder:work:false', ['folder:sub:false', 'In sub'], 'In work'])
  expect(tree).toContainEqual(['folder:bare:false'])
  expect(shape(listTree(state, 'in work', none))).toEqual([['folder:work:false', 'In work']])
  expect(shape(listTree(state, 'older', none))).toEqual(['list.no_results'])
  expect([unreadIn(state, 'work'), totalUnread(state)]).toEqual([3, 3])
  state.prefs = { ...state.prefs, liveOnly: true }
  expect(shape(listTree(state, '', none))).toEqual([['plugin:tools:false', ['Plugin chat']]])
})

test('live only keeps a conversation whose machine is off, without the live dot and with the machine off line', () => {
  const state = sample()
  state.prefs = { ...state.prefs, liveOnly: true }
  state.dashboard = {
    ...bootPayload().dashboard,
    machines: [],
    sessions: [
      {
        conversationId: ulid(4),
        title: 'Loose',
        status: 'ended',
        machineId: 'm1',
        machineName: 'MacBook',
        provider: 'claude',
        capabilities: bootPayload().dashboard.sessions[0]?.capabilities ?? ({} as never),
        offline: true,
        actions: [],
      },
    ],
  }
  expect(shape(listTree(state, '', none))).toEqual(['section:ungrouped', 'Loose', ['plugin:tools:false', ['Plugin chat']]])
  const parts = row(state, 4)
  expect(parts.live).toBe(false)
  expect(parts.sub.text).toBe('MacBook is off')
})

test('row parts carry the unread count, the draft, the preview and the closed look', () => {
  const state = sample()
  state.drafts.set(ulid(2), '  half   written ')
  const parts = row(state, 2)
  expect(parts.unread).toBe(3)
  expect(parts.sub).toEqual({ draft: 'half written', own: false, text: '' })
  expect(parts.closed).toBe(false)
  expect(parts.pinned).toBe(false)
  expect(row(state, 1).pinned).toBe(true)
  expect(parts.initials).toBe('IW')
})

test('the row time follows the last message, its tick shows only for own messages and the order follows it', () => {
  const state = createState()
  const first = conversation(1, { updatedAt: 900 })
  const second = conversation(2, { updatedAt: 100 })
  applyBoot(
    state,
    bootPayload({ conversations: [first, second], lastMessages: [message(5, second.id, { createdAt: NOW, author: { kind: 'user' }, delivery: 'stored' })] }),
  )
  expect(rowPartsOf(state, second, NOW).tick).toBe('stored')
  expect(rowPartsOf(state, second, NOW).time).toBe(listTime(state.locale, NOW, NOW))
  expect(rowPartsOf(state, first, NOW).tick).toBeUndefined()
  expect(rowPartsOf(state, first, NOW).time).toBe(listTime(state.locale, 900, NOW))
  expect(inFolder(state, null).map((item) => item.id)).toEqual([second.id, first.id])
})

function liveRig() {
  const state = createState()
  const older = conversation(1, { updatedAt: 900 })
  const newer = conversation(2, { updatedAt: 100 })
  applyBoot(
    state,
    bootPayload({
      conversations: [older, newer],
      lastMessages: [message(3, older.id, { createdAt: 1000, author: { kind: 'user' }, delivery: 'stored' }), message(4, newer.id, { createdAt: 2000 })],
    }),
  )
  return { state, older, newer }
}

test('a new message moves its row to the top and updates its time', () => {
  const { state, older, newer } = liveRig()
  expect(inFolder(state, null).map((item) => item.id)).toEqual([newer.id, older.id])
  applyEvent(state, { type: 'message.created', seq: 1, at: 1, message: message(9, older.id, { createdAt: NOW }) })
  expect(inFolder(state, null).map((item) => item.id)).toEqual([older.id, newer.id])
  state.prefs = { ...state.prefs, pinned: [newer.id, older.id] }
  expect(pinnedList(state).map((item) => item.id)).toEqual([older.id, newer.id])
  expect(rowPartsOf(state, older, NOW).time).toBe(listTime(state.locale, NOW, NOW))
  expect(rowPartsOf(state, older, NOW).tick).toBeUndefined()
})

test('a delivery update flips the single tick to a double tick', () => {
  const { state, older } = liveRig()
  expect(rowPartsOf(state, older, NOW).tick).toBe('stored')
  applyEvent(state, {
    type: 'message.updated',
    seq: 1,
    at: 1,
    message: message(3, older.id, { createdAt: 1000, author: { kind: 'user' }, delivery: 'delivered' }),
  })
  expect(rowPartsOf(state, older, NOW).tick).toBe('delivered')
})

test('a read update turns the double tick into the read tick and an unknown state counts as delivered', () => {
  const { state, older } = liveRig()
  const update = (seq: number, delivery: 'read' | 'seen') => {
    applyEvent(state, {
      type: 'message.updated',
      seq,
      at: seq,
      message: message(3, older.id, { createdAt: 1000, author: { kind: 'user' }, delivery: delivery as 'read' }),
    })
  }
  update(1, 'read')
  expect(rowPartsOf(state, older, NOW).tick).toBe('read')
  update(2, 'seen')
  expect(rowPartsOf(state, older, NOW).tick).toBe('delivered')
})

test('a deleted last message keeps its time and position and shows no tick and no own marker', () => {
  const { state, older, newer } = liveRig()
  const before = rowPartsOf(state, older, NOW).time
  applyEvent(state, { type: 'message.deleted', seq: 1, at: 5000, conversationId: older.id, id: ulid(3) })
  const parts = rowPartsOf(state, older, NOW)
  expect(parts.time).toBe(before)
  expect(parts.tick).toBeUndefined()
  expect(parts.sub.own).toBe(false)
  expect(parts.sub.text).toBe('Deleted message')
  expect(inFolder(state, null).map((item) => item.id)).toEqual([newer.id, older.id])
})

test('a draft or a status line shows no tick next to the time', () => {
  const { state, older } = liveRig()
  state.drafts.set(older.id, 'half written')
  expect(rowPartsOf(state, older, NOW).tick).toBeUndefined()
})

test('conversations with the same activity are ordered by id', () => {
  const state = createState()
  const first = conversation(1, { updatedAt: 5 })
  const second = conversation(2, { updatedAt: 5 })
  applyBoot(state, bootPayload({ conversations: [second, first] }))
  expect(inFolder(state, null).map((item) => item.id)).toEqual([first.id, second.id])
})
