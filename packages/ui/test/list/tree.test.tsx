import { expect, test } from 'bun:test'
import { applyEvent, en, select } from '@scherff/client'
import {
  act,
  conversation,
  fireAt,
  fireEvent,
  folder,
  folderOf,
  liveEntry,
  menuItem,
  menuItems,
  must,
  placed,
  rgba,
  rig,
  rowOf,
  touch,
  typeInto,
  ulid,
  within,
} from './support'
import type { ListRig } from './support'
import { tokens } from '../../src/theme/tokens'

const bg = (el: Element | null): string => getComputedStyle(must(must(el).firstElementChild)).backgroundColor

test('a row shows the title, live dot, machine and account line, time and unread badge', () => {
  const r = rig({ conversations: [conversation(1, { title: 'Fix login', cwd: '/work/api' }), conversation(2, { status: 'closed' })], live: [1] })
  r.update(() => {
    r.state.dashboard = { ...must(r.state.dashboard), sessions: [liveEntry(1, 'mac', 'work')] }
    r.state.readState.set(ulid(1), { readUpTo: undefined, unread: 3 })
    applyEvent(r.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(1, { title: 'Fix login', cwd: '/work/api' }) })
  })
  const first = must(rowOf(r, 1))
  expect(within(first, 'name')?.textContent).toBe('Fix login')
  expect(within(first, 'dot')).not.toBeNull()
  expect(within(first, 'sub')?.textContent).toBe(`${en['list.live']} · mac · work · api`)
  expect(within(first, 'badge')?.textContent).toBe('3')
  expect(within(first, 'time')?.textContent).not.toBe('')
  expect(getComputedStyle(must(within(rowOf(r, 2), 'name'))).color).toBe(rgba(tokens.color.dim))
  expect(within(rowOf(r, 2), 'sub')?.textContent).toBe(en['list.closed'])
  expect(within(rowOf(r, 2), 'dot')).toBeNull()
})

test('a draft replaces the sub line except for the open conversation', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)] })
  r.update(() => {
    r.state.drafts.set(ulid(1), 'half  written\nnote')
    applyEvent(r.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(1) })
  })
  expect(within(rowOf(r, 1), 'sub')?.textContent).toBe(`${en['list.draft']} half written note`)
  r.update(() => {
    r.state.current = ulid(1)
    applyEvent(r.state, { type: 'conversation.updated', seq: 2, at: 1, conversation: conversation(1) })
  })
  expect(within(rowOf(r, 1), 'draft')).toBeNull()
})

test('clicking a row selects it', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)] })
  fireEvent.click(must(rowOf(r, 2)))
  expect(r.state.current).toBe(ulid(2))
  expect(bg(rowOf(r, 2))).toBe(rgba(tokens.color.sel))
})

test('search is case insensitive in the user locale', () => {
  const r = rig({
    locale: 'tr',
    conversations: [conversation(1, { title: 'Isparta' }), conversation(2, { title: 'İzmir' }), conversation(3, { title: 'Ankara' })],
  })
  const search = must(r.view.queryByTestId('search')) as HTMLInputElement
  const type = (text: string): void => {
    typeInto(search, text)
  }
  type('ISPARTA')
  expect(r.rows()).toEqual(['Isparta'])
  type('izmir')
  expect(r.rows()).toEqual(['İzmir'])
  type('zzz')
  expect(r.rows()).toEqual([])
  expect(r.view.getByTestId('none').textContent).not.toBe('')
})

test('pin and unpin go through the prefs and move the row into the pinned section', async () => {
  const r = rig({ conversations: [conversation(1), conversation(2)] })
  fireEvent.contextMenu(must(rowOf(r, 2)))
  fireEvent.click(must(menuItem(r, en['conversation.pin'])))
  await r.settle()
  expect(r.fake.calls.at(-1)).toEqual({ method: 'POST', path: 'prefs', body: { pinned: [ulid(2)] } })
  expect(r.view.getByTestId('sect-pinned').textContent).toBe(en['list.pinned'])
  expect(r.rows()[0]).toBe('Conversation 2')
  fireEvent.contextMenu(must(rowOf(r, 2)))
  fireEvent.click(must(menuItem(r, en['conversation.unpin'])))
  await r.settle()
  expect(r.fake.calls.at(-1)?.body).toEqual({ pinned: [] })
})

test('folder rows add up unread of everything inside and muted folders get a quiet badge', () => {
  const r = rig({
    conversations: [conversation(1), conversation(2)],
    folders: [folder('a', 'A', { muted: true }), folder('b', 'B', { parentId: 'a' })],
    placements: [placed(1, 'a'), placed(2, 'b')],
  })
  r.update(() => {
    r.state.readState.set(ulid(1), { readUpTo: undefined, unread: 2 })
    r.state.readState.set(ulid(2), { readUpTo: undefined, unread: 5 })
    applyEvent(r.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(1) })
  })
  expect(within(folderOf(r, 'a'), 'badge')?.textContent).toBe('7')
  expect(getComputedStyle(must(within(rowOf(r, 1), 'badge'))).backgroundColor).toBe(rgba(tokens.color.badgeMute))
})

test('collapsing a folder hides its rows and is remembered by a new list in the same browser', () => {
  const options = { conversations: [conversation(1)], folders: [folder('a', 'A')], placements: [placed(1, 'a')] }
  const r = rig(options)
  expect(r.rows()).toEqual(['Conversation 1'])
  fireEvent.click(must(folderOf(r, 'a')))
  expect(r.rows()).toEqual([])
  r.view.unmount()
  const again = rig({ ...options, keepStorage: true })
  expect(again.rows()).toEqual([])
  fireEvent.click(must(folderOf(again, 'a')))
})

test('hidden folders and their conversations are not listed', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)], folders: [folder('h', 'Hidden', { hidden: true })], placements: [placed(1, 'h')] })
  expect(r.folderRows()).toEqual([])
  expect(r.rows()).toEqual(['Conversation 2'])
})

test('a dragged row loses its dragging look when the drag ends without a drop', () => {
  const r = rig({ conversations: [conversation(1)], folders: [folder('a', 'A')] })
  const opacity = (el: Element | null): string => getComputedStyle(must(must(el).firstElementChild)).opacity
  fireEvent.dragStart(must(rowOf(r, 1)))
  expect(opacity(rowOf(r, 1))).toBe('0.4')
  fireEvent.dragEnd(must(rowOf(r, 1)))
  expect(opacity(rowOf(r, 1))).not.toBe('0.4')
  fireEvent.dragStart(must(folderOf(r, 'a')))
  fireEvent.dragEnd(must(folderOf(r, 'a')))
  expect(opacity(folderOf(r, 'a'))).not.toBe('0.4')
})

const arranges = (r: ListRig): unknown[] => r.fake.calls.filter((c) => c.path === 'folders/arrange').map((c) => c.body)
const reloads = (r: ListRig): number => r.fake.calls.filter((c) => c.method === 'GET' && c.path === 'folders').length

test('dropping a conversation on a folder places it there at the end', async () => {
  const r = rig({ conversations: [conversation(1), conversation(2)], folders: [folder('a', 'A')], placements: [placed(2, 'a', 0)] })
  fireEvent.dragStart(must(rowOf(r, 1)))
  fireEvent.dragOver(must(folderOf(r, 'a')))
  fireEvent.drop(must(folderOf(r, 'a')))
  await r.settle()
  expect(arranges(r)).toEqual([{ placements: [{ conversationId: ulid(1), folderId: 'a', order: 1 }], folders: [] }])
  expect(reloads(r)).toBe(1)
})

test('dropping before a sibling renumbers the folder', async () => {
  const r = rig({
    conversations: [conversation(1), conversation(2), conversation(3)],
    folders: [folder('a', 'A')],
    placements: [placed(1, 'a', 0), placed(2, 'a', 1), placed(3, 'a', 2)],
  })
  fireEvent.dragStart(must(rowOf(r, 3)))
  fireEvent.dragOver(must(rowOf(r, 1)))
  fireEvent.drop(must(rowOf(r, 1)))
  await r.settle()
  expect(arranges(r)).toEqual([
    {
      placements: [
        { conversationId: ulid(3), folderId: 'a', order: 0 },
        { conversationId: ulid(1), folderId: 'a', order: 1 },
        { conversationId: ulid(2), folderId: 'a', order: 2 },
      ],
      folders: [],
    },
  ])
  expect(reloads(r)).toBe(1)
})

test('dropping on the ungrouped label takes a conversation out of its folder and unpins it', async () => {
  const r = rig({ conversations: [conversation(1)], folders: [folder('a', 'A')], placements: [placed(1, 'a')], prefs: { pinned: [ulid(1)] } })
  const label = r.view.getByTestId('sect-ungrouped')
  fireEvent.dragStart(must(rowOf(r, 1)))
  fireEvent.dragOver(label)
  fireEvent.drop(label)
  await r.settle()
  expect(arranges(r)).toEqual([{ placements: [{ conversationId: ulid(1), folderId: null, order: 0 }], folders: [] }])
  expect(r.fake.calls.find((c) => c.path === 'prefs')?.body).toEqual({ pinned: [] })
})

test('dragging a folder onto another reparents it and never onto its own descendant', async () => {
  const r = rig({ folders: [folder('a', 'A'), folder('b', 'B'), folder('c', 'C', { parentId: 'a' })] })
  fireEvent.dragStart(must(folderOf(r, 'a')))
  fireEvent.dragOver(must(folderOf(r, 'c')))
  fireEvent.drop(must(folderOf(r, 'c')))
  await r.settle()
  expect(r.fake.calls.filter((c) => c.path === 'folders/update')).toEqual([])
  fireEvent.dragStart(must(folderOf(r, 'c')))
  fireEvent.dragOver(must(folderOf(r, 'b')))
  fireEvent.drop(must(folderOf(r, 'b')))
  await r.settle()
  expect(r.fake.calls.filter((c) => c.path === 'folders/update').map((c) => c.body)).toEqual([{ id: 'c', parentId: 'b' }])
})

test('the new session shortcut sits next to the new folder button and opens the new session dialog', () => {
  const r = rig()
  const buttons = [...r.view.getByTestId('lhead').querySelectorAll('[role="button"],[role="switch"]')].map((b) => b.getAttribute('data-testid'))
  expect(buttons.indexOf('newsession')).toBe(buttons.indexOf('newfolder') + 1)
  expect(r.view.getByTestId('newsession').getAttribute('aria-label')).toBe(en['list.new_session'])
  fireEvent.click(r.view.getByTestId('newsession'))
  expect(r.opened.tags).toEqual(['new-session'])
})

test('new, rename and remove folder ask first and call the folder routes', async () => {
  const r = rig({ folders: [folder('a', 'A')] })
  r.fake.on('POST', 'folders/create', () => ({ body: { folder: folder('n', 'Made') } }))
  r.fake.on('POST', 'folders/update', () => ({ body: { folder: folder('a', 'Renamed') } }))
  r.fake.on('POST', 'folders/remove', () => ({ body: {} }))
  r.answers.prompt = 'Made'
  fireEvent.click(r.view.getByTestId('newfolder'))
  await r.settle()
  expect(r.fake.calls.find((c) => c.path === 'folders/create')?.body).toEqual({ name: 'Made', parentId: null })
  r.answers.prompt = 'Renamed'
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.rename'])))
  await r.settle()
  expect(r.fake.calls.find((c) => c.path === 'folders/update')?.body).toEqual({ id: 'a', name: 'Renamed' })
  r.answers.confirm = false
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.remove'])))
  await r.settle()
  expect(r.fake.calls.some((c) => c.path === 'folders/remove')).toBe(false)
  r.answers.confirm = true
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.remove'])))
  await r.settle()
  expect(r.fake.calls.find((c) => c.path === 'folders/remove')?.body).toEqual({ id: 'a' })
})

test('mute and hide from the folder menu go to folders/update', async () => {
  const r = rig({ folders: [folder('a', 'A')] })
  r.fake.on('POST', 'folders/update', () => ({ body: { folder: folder('a', 'A') } }))
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.mute'])))
  await r.settle()
  expect(r.fake.calls.find((c) => c.path === 'folders/update')?.body).toEqual({ id: 'a', muted: true })
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.hide'])))
  await r.settle()
  expect(r.fake.calls.filter((c) => c.path === 'folders/update').at(-1)?.body).toEqual({ id: 'a', hidden: true })
})

test('a failed folder call is reported through the toast catalog', async () => {
  const r = rig({ folders: [folder('a', 'A')] })
  r.answers.confirm = true
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.remove'])))
  await r.settle()
  expect(r.toasts).toEqual([en['list.failed']])
})

test('a long press on touch opens the menu and moving the finger cancels it', () => {
  const r = rig({ conversations: [conversation(1)] })
  fireEvent.touchStart(must(rowOf(r, 1)), touch(5))
  fireEvent.touchMove(must(rowOf(r, 1)), touch(40))
  r.update(() => {
    r.timers.fire()
  })
  expect(r.view.queryByTestId('menu')).toBeNull()
  fireEvent.touchStart(must(rowOf(r, 1)), touch(5))
  r.update(() => {
    r.timers.fire()
  })
  expect(r.view.queryByTestId('menu')).not.toBeNull()
  fireEvent.touchEnd(must(rowOf(r, 1)), touch(5))
  fireEvent.click(must(rowOf(r, 1)))
  expect(r.state.current).toBeUndefined()
})

test('a pinned conversation inside a hidden folder is not listed either', () => {
  const r = rig({
    conversations: [conversation(1), conversation(2)],
    folders: [folder('h', 'Hidden', { hidden: true }), folder('k', 'Kid', { parentId: 'h' })],
    placements: [placed(1, 'k')],
    prefs: { pinned: [ulid(1), ulid(2)] },
  })
  expect(r.rows()).toEqual(['Conversation 2'])
})

test('folders follow their order and fall back to the name for folders without one', () => {
  const r = rig({
    folders: [
      folder('a', 'Alpha'),
      folder('b', 'Bravo', { order: 1 }),
      folder('c', 'Charlie', { order: 0 }),
      folder('d', 'Delta'),
      folder('e', 'Echo', { parentId: 'a' }),
    ],
  })
  expect(r.folderRows()).toEqual(['Charlie', 'Bravo', 'Alpha', 'Echo', 'Delta'])
})

function aim(el: Element | null): void {
  Object.assign(must(el), { getBoundingClientRect: () => ({ top: 0, height: 100, left: 0, width: 100, right: 100, bottom: 100, x: 0, y: 0 }) })
}

test('dropping a folder on the top edge of a sibling puts it before that sibling and renumbers the others', async () => {
  const r = rig({ folders: [folder('a', 'A', { order: 0 }), folder('b', 'B', { order: 1 }), folder('c', 'C', { order: 2 })] })
  fireEvent.dragStart(must(folderOf(r, 'c')))
  aim(folderOf(r, 'a'))
  fireAt(folderOf(r, 'a'), 'dragover', 5)
  expect(must(folderOf(r, 'a')).firstElementChild?.getAttribute('style')).toContain('box-shadow')
  fireAt(folderOf(r, 'a'), 'drop', 5)
  await r.settle()
  expect(r.fake.calls.filter((c) => c.path === 'folders/update')).toEqual([])
  expect(arranges(r)).toEqual([
    {
      placements: [],
      folders: [
        { id: 'c', order: 0, parentId: null },
        { id: 'a', order: 1 },
        { id: 'b', order: 2 },
      ],
    },
  ])
  expect(reloads(r)).toBe(1)
})

test('a folder dropped before a sibling in another parent moves into that parent', async () => {
  const r = rig({ folders: [folder('a', 'A'), folder('b', 'B', { parentId: 'a', order: 0 }), folder('c', 'C', { parentId: 'a', order: 1 }), folder('z', 'Z')] })
  fireEvent.dragStart(must(folderOf(r, 'z')))
  aim(folderOf(r, 'c'))
  fireAt(folderOf(r, 'c'), 'dragover', 5)
  fireAt(folderOf(r, 'c'), 'drop', 5)
  await r.settle()
  expect(arranges(r)).toEqual([
    {
      placements: [],
      folders: [
        { id: 'z', order: 1, parentId: 'a' },
        { id: 'c', order: 2 },
      ],
    },
  ])
})

test('the top edge of a folder is not a before zone for a folder inside the dragged one', async () => {
  const r = rig({ folders: [folder('a', 'A'), folder('c', 'C', { parentId: 'a' })] })
  fireEvent.dragStart(must(folderOf(r, 'a')))
  aim(folderOf(r, 'c'))
  fireAt(folderOf(r, 'c'), 'dragover', 5)
  fireAt(folderOf(r, 'c'), 'drop', 5)
  await r.settle()
  expect(r.fake.calls.filter((c) => c.path === 'folders/update')).toEqual([])
})

test('the folder menu moves a folder down by renumbering its siblings', async () => {
  const r = rig({ folders: [folder('a', 'A'), folder('b', 'B'), folder('c', 'C')] })
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  fireEvent.click(must(menuItem(r, en['folder.down'])))
  await r.settle()
  expect(r.fake.calls.filter((c) => c.path === 'folders/update')).toEqual([])
  expect(arranges(r)).toEqual([
    {
      placements: [],
      folders: [
        { id: 'b', order: 0 },
        { id: 'a', order: 1 },
        { id: 'c', order: 2 },
      ],
    },
  ])
  expect(reloads(r)).toBe(1)
})

test('the folder menu moves a folder up and disables the moves that go nowhere', async () => {
  const r = rig({ folders: [folder('a', 'A', { order: 0 }), folder('b', 'B', { order: 1 })] })
  fireEvent.contextMenu(must(folderOf(r, 'a')))
  expect(menuItem(r, en['folder.up'])?.disabled).toBe(true)
  expect(menuItem(r, en['folder.down'])?.disabled).toBe(false)
  fireEvent.contextMenu(must(folderOf(r, 'b')))
  expect(menuItem(r, en['folder.down'])?.disabled).toBe(true)
  fireEvent.click(must(menuItem(r, en['folder.up'])))
  await r.settle()
  expect(arranges(r)).toEqual([
    {
      placements: [],
      folders: [
        { id: 'b', order: 0 },
        { id: 'a', order: 1 },
      ],
    },
  ])
})

test('toggling a folder marks only that row and its children for animation, and the mark is gone after the next redraw', () => {
  const r = rig({ folders: [folder('a', 'A')], conversations: [conversation(1)], placements: [placed(1, 'a')] })
  const chevron = (): HTMLElement | null => within(folderOf(r, 'a'), 'chev')
  const marked = (): boolean => (chevron()?.className ?? '').includes('animationKeyframes')
  fireEvent.click(must(folderOf(r, 'a')))
  expect(marked()).toBe(true)
  fireEvent.click(must(folderOf(r, 'a')))
  expect(marked()).toBe(true)
  expect(r.view.queryByTestId('nested')).not.toBeNull()
  act(() => {
    select(r.state, ulid(1))
  })
  expect(marked()).toBe(false)
})

export { menuItems }
