import { expect, test } from 'bun:test'
import { applyBoot, createCollapsed, createState, listTree, rowPartsOf, tabOf } from '../src/index'
import type { ListNode } from '../src/index'
import { bootPayload, conversation, ulid } from './support'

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

test('the tree lists pinned, folders with their children, plugin groups and loose conversations in the panel order', () => {
  expect(shape(listTree(sample(), '', none))).toEqual([
    'section:pinned',
    'Pinned one',
    ['folder:work:false', ['folder:sub:false', 'In sub'], 'In work'],
    ['plugin:tools:false', ['Plugin chat']],
    'section:ungrouped',
    'Loose',
  ])
})

test('a collapsed folder keeps its row but has no children, and a search ignores collapsing', () => {
  const state = sample()
  const collapsed = createCollapsed(undefined)
  collapsed.toggle(tabOf(state), 'work')
  collapsed.toggle(tabOf(state), 'plugin:tools')
  expect(shape(listTree(state, '', collapsed)).slice(2, 4)).toEqual([['folder:work:true'], ['plugin:tools:true', []]])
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

test('row parts carry the unread count, the draft, the preview and the closed look', () => {
  const state = sample()
  state.drafts.set(ulid(2), '  half   written ')
  const parts = row(state, 2)
  expect(parts.unread).toBe(3)
  expect(parts.sub).toEqual({ draft: 'half written', text: '' })
  expect(parts.closed).toBe(false)
  expect(parts.pinned).toBe(false)
  expect(row(state, 1).pinned).toBe(true)
  expect(parts.initials).toBe('IW')
})
