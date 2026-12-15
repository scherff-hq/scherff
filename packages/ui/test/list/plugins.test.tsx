import { expect, test } from 'bun:test'
import { applyEvent, en } from '@scherff/client'
import { act, conversation, fireEvent, must, rig, rowOf, ulid, within } from './support'

const plugged = (n: number, plugin: string, extra = {}) => conversation(n, { kind: 'plugin', plugin, title: `Topic ${String(n)}`, ...extra })

const groups = (r: ReturnType<typeof rig>): HTMLElement[] => [...r.view.container.querySelectorAll<HTMLElement>('[data-testid^="plugin-"]')]
const rowIds = (el: Element): (string | null)[] =>
  [...el.querySelectorAll('[data-testid^="row-"]')].map((row) => row.getAttribute('data-testid')?.slice(4) ?? null)

test('plugin conversations sit in one group per plugin and not among the ungrouped ones', () => {
  const r = rig({ conversations: [plugged(1, 'alpha'), plugged(2, 'beta'), plugged(3, 'alpha'), conversation(4)] })
  expect(r.folderRows()).toEqual(['alpha', 'beta'])
  expect(groups(r).map((group) => group.getAttribute('data-testid'))).toEqual(['plugin-alpha', 'plugin-beta'])
  const alpha = must(groups(r)[0]?.parentElement)
  expect(rowIds(alpha)).toEqual([ulid(1), ulid(3)])
  expect(r.rows().filter((title) => title === 'Conversation 4')).toHaveLength(1)
})

test('open plugin conversations are live, closed ones show as closed, and a reopen brings the row back to live', () => {
  const r = rig({ conversations: [plugged(1, 'alpha'), plugged(2, 'alpha', { status: 'closed' })] })
  const row = (n: number) => must(rowOf(r, n))
  expect(within(row(1), 'dot')).not.toBeNull()
  expect(within(row(1), 'sub')?.textContent).toBe(en['list.live'])
  expect(within(row(2), 'dot')).toBeNull()
  expect(within(row(2), 'sub')?.textContent).toBe(en['list.closed'])
  act(() => {
    applyEvent(r.state, { type: 'conversation.reopened', seq: 1, at: 1, conversation: plugged(2, 'alpha', { status: 'open' }) })
  })
  expect(within(row(2), 'dot')).not.toBeNull()
  expect(rowIds(r.view.container)).toEqual([ulid(1), ulid(2)])
})

test('open plugin conversations come before closed ones in their group', () => {
  const r = rig({ conversations: [plugged(1, 'alpha', { status: 'closed', updatedAt: 9 }), plugged(2, 'alpha', { updatedAt: 1 })] })
  expect(r.rows()).toEqual(['Topic 2', 'Topic 1'])
})

test('clicking the group row folds it and a plugin conversation opens like any other', () => {
  const r = rig({ conversations: [plugged(1, 'alpha')] })
  fireEvent.click(must(rowOf(r, 1)))
  expect(r.state.current).toBe(ulid(1))
  fireEvent.click(must(groups(r)[0]))
  expect(r.rows()).toEqual([])
  fireEvent.click(must(groups(r)[0]))
  expect(r.rows()).toEqual(['Topic 1'])
})

test('live-only filtering keeps open plugin conversations and hides closed ones', () => {
  const r = rig({ conversations: [plugged(1, 'alpha'), plugged(2, 'alpha', { status: 'closed' })], prefs: { liveOnly: true } })
  expect(r.rows()).toEqual(['Topic 1'])
})

test('a plugin conversation the user placed in a folder shows there instead of the plugin group', () => {
  const r = rig({
    conversations: [plugged(1, 'alpha')],
    folders: [{ id: 'f1', name: 'Mine', parentId: null }],
    placements: [{ conversationId: ulid(1), folderId: 'f1', order: 0 }],
  })
  expect(r.folderRows()).toEqual(['Mine'])
})
