import type { Conversation } from '@scherff/sdk/browser'
import type { Folder } from '../api/schemas'
import type { State } from '../state'
import { unreadOf } from '../state'
import type { Collapsed, Tab } from './collapse'
import { filteringAt, folderShown, inFolder, pinnedList, pluginGroups, shownKids, visible } from './model'

export type ListNode =
  | { kind: 'section'; id: 'pinned' | 'ungrouped' }
  | { kind: 'conversation'; conversation: Conversation }
  | { kind: 'folder'; folder: Folder; level: number; closed: boolean; children: ListNode[] }
  | { kind: 'plugin'; plugin: string; unread: number; closed: boolean; conversations: Conversation[] }
  | { kind: 'empty'; text: 'list.empty' | 'list.no_results' }

export function tabOf(state: State): Tab {
  return state.prefs.liveOnly ? 'live' : 'all'
}

function folderNode(state: State, folder: Folder, level: number, query: string, collapsed: Collapsed): ListNode {
  const closed = query === '' && collapsed.has(tabOf(state), folder.id)
  if (closed) return { kind: 'folder', folder, level, closed, children: [] }
  const children: ListNode[] = [
    ...shownKids(state, folder.id)
      .filter((item) => folderShown(state, item, query))
      .map((kid) => folderNode(state, kid, level + 1, query, collapsed)),
    ...inFolder(state, folder.id)
      .filter((item) => visible(state, item, query))
      .map((conversation): ListNode => ({ kind: 'conversation', conversation })),
  ]
  return { kind: 'folder', folder, level, closed, children }
}

function pluginNodes(state: State, query: string, collapsed: Collapsed): ListNode[] {
  const nodes: ListNode[] = []
  for (const [plugin, conversations] of pluginGroups(state)) {
    const shown = conversations.filter((item) => visible(state, item, query))
    if (shown.length === 0 && filteringAt(state, null, query)) continue
    const closed = query === '' && collapsed.has(tabOf(state), `plugin:${plugin}`)
    const unread = conversations.filter((item) => visible(state, item, '')).reduce((sum, item) => sum + unreadOf(state, item.id), 0)
    nodes.push({ kind: 'plugin', plugin, unread, closed, conversations: closed ? [] : shown })
  }
  return nodes
}

export function listTree(state: State, query: string, collapsed: Collapsed): ListNode[] {
  const asNodes = (list: Conversation[]): ListNode[] => list.map((conversation) => ({ kind: 'conversation', conversation }))
  const pinned = pinnedList(state).filter((item) => visible(state, item, query))
  const roots = shownKids(state, null)
    .filter((item) => folderShown(state, item, query))
    .map((folder) => folderNode(state, folder, 0, query, collapsed))
  const groups = pluginNodes(state, query, collapsed)
  const loose = inFolder(state, null).filter((item) => visible(state, item, query))
  const nodes: ListNode[] = [
    ...(pinned.length > 0 ? [{ kind: 'section', id: 'pinned' } as const, ...asNodes(pinned)] : []),
    ...roots,
    ...groups,
    ...(loose.length > 0 || !filteringAt(state, null, query) ? [{ kind: 'section', id: 'ungrouped' } as const] : []),
    ...asNodes(loose),
  ]
  if (pinned.length === 0 && roots.length === 0 && groups.length === 0 && loose.length === 0)
    nodes.push({ kind: 'empty', text: query === '' ? 'list.empty' : 'list.no_results' })
  return nodes
}
