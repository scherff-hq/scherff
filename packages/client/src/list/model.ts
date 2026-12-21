import type { Conversation } from '@scherff/sdk/browser'
import type { Folder } from '../api/schemas'
import { isLiveOnly, lastMessageOf, unreadOf } from '../state'
import type { State } from '../state'
import { titleOf } from '../format'

export function activityOf(state: State, conversation: Conversation): number {
  return lastMessageOf(state, conversation.id)?.createdAt ?? conversation.updatedAt
}

export function isLive(state: State, conversationId: string): boolean {
  const conversation = state.conversations.get(conversationId)
  if (conversation?.kind === 'plugin') return conversation.status === 'open'
  return state.dashboard?.sessions.some((session) => session.conversationId === conversationId && session.offline !== true) === true
}

export function isAway(state: State, conversationId: string): boolean {
  return state.dashboard?.sessions.some((session) => session.conversationId === conversationId && session.offline === true) === true
}

export function folderOf(state: State, conversationId: string): string | null {
  const placed = state.placements.find((placement) => placement.conversationId === conversationId)?.folderId
  return placed !== undefined && state.folders.some((folder) => folder.id === placed) ? placed : null
}

function lineage(state: State, folderId: string | null, test: (folder: Folder) => boolean): boolean {
  const seen = new Set<string>()
  let cursor = state.folders.find((folder) => folder.id === folderId)
  while (cursor !== undefined && !seen.has(cursor.id)) {
    if (test(cursor)) return true
    seen.add(cursor.id)
    const parent: string | null = cursor.parentId
    cursor = state.folders.find((folder) => folder.id === parent)
  }
  return false
}

export function hiddenIn(state: State, folderId: string | null): boolean {
  return lineage(state, folderId, (folder) => folder.hidden === true)
}

export function mutedIn(state: State, folderId: string | null): boolean {
  return lineage(state, folderId, (folder) => folder.muted === true || folder.hidden === true)
}

export function isInside(state: State, folderId: string, ancestor: string): boolean {
  return lineage(state, folderId, (folder) => folder.id === ancestor)
}

export function kids(state: State, parentId: string | null): Folder[] {
  const rank = (folder: Folder): number => folder.order ?? Number.POSITIVE_INFINITY
  return state.folders
    .filter((folder) => folder.parentId === parentId)
    .sort((a, b) => {
      const ranked = rank(a) === rank(b) ? 0 : rank(a) < rank(b) ? -1 : 1
      return ranked || a.name.localeCompare(b.name, state.locale) || a.id.localeCompare(b.id)
    })
}

export function shownKids(state: State, parentId: string | null): Folder[] {
  return kids(state, parentId).filter((folder) => folder.hidden !== true)
}

function folderLookup(state: State): (conversationId: string) => string | null {
  const placed = new Map<string, string | null>()
  for (const placement of state.placements) if (!placed.has(placement.conversationId)) placed.set(placement.conversationId, placement.folderId)
  const known = new Set(state.folders.map((folder) => folder.id))
  return (conversationId) => {
    const folderId = placed.get(conversationId)
    return folderId !== undefined && folderId !== null && known.has(folderId) ? folderId : null
  }
}

function listed(state: State, lookup: (conversationId: string) => string | null = folderLookup(state)): Conversation[] {
  const hidden = new Map<string | null, boolean>()
  const isHidden = (folderId: string | null): boolean => {
    let known = hidden.get(folderId)
    if (known === undefined) {
      known = hiddenIn(state, folderId)
      hidden.set(folderId, known)
    }
    return known
  }
  return [...state.conversations.values()].filter((conversation) => conversation.kind !== 'control' && !isHidden(lookup(conversation.id)))
}

function orderOf(state: State, id: string): number {
  return state.placements.find((placement) => placement.conversationId === id)?.order ?? 0
}

const grouped = (conversation: Conversation): boolean => conversation.kind === 'plugin' && conversation.plugin !== undefined

export function inFolder(state: State, folderId: string | null): Conversation[] {
  const lookup = folderLookup(state)
  return listed(state, lookup)
    .filter(
      (conversation) => !state.prefs.pinned.includes(conversation.id) && lookup(conversation.id) === folderId && !(folderId === null && grouped(conversation)),
    )
    .sort((a, b) => orderOf(state, a.id) - orderOf(state, b.id) || activityOf(state, b) - activityOf(state, a) || a.id.localeCompare(b.id))
}

export function pinnedList(state: State): Conversation[] {
  return listed(state)
    .filter((conversation) => state.prefs.pinned.includes(conversation.id))
    .sort((a, b) => activityOf(state, b) - activityOf(state, a) || a.id.localeCompare(b.id))
}

export function visible(state: State, conversation: Conversation, query: string): boolean {
  if (isLiveOnly(state, folderOf(state, conversation.id)) && !isLive(state, conversation.id) && !isAway(state, conversation.id)) return false
  return query === '' || titleOf(conversation).toLocaleLowerCase(state.locale).includes(query)
}

export function shareTargets(state: State, query: string): Conversation[] {
  const wanted = query.trim().toLocaleLowerCase(state.locale)
  return listed(state)
    .filter((conversation) => visible(state, conversation, wanted))
    .sort((a, b) => activityOf(state, b) - activityOf(state, a) || a.id.localeCompare(b.id))
}

export function shownIn(state: State, folderId: string, query: string): Conversation[] {
  const all = inFolder(state, folderId)
  if (state.prefs.liveOnly || all.some((conversation) => visible(state, conversation, ''))) {
    return all.filter((conversation) => visible(state, conversation, query))
  }
  const newest = [...all].sort((a, b) => activityOf(state, b) - activityOf(state, a) || a.id.localeCompare(b.id)).slice(0, 1)
  return newest.filter((conversation) => query === '' || titleOf(conversation).toLocaleLowerCase(state.locale).includes(query))
}

export function hasVisible(state: State, folderId: string, query: string): boolean {
  return shownIn(state, folderId, query).length > 0 || shownKids(state, folderId).some((kid) => hasVisible(state, kid.id, query))
}

export function filteringAt(state: State, folderId: string | null, query: string): boolean {
  return query !== '' || isLiveOnly(state, folderId)
}

export function folderShown(state: State, folder: Folder, query: string): boolean {
  return (query === '' && !state.prefs.liveOnly) || !filteringAt(state, folder.id, query) || hasVisible(state, folder.id, query)
}

export function unreadIn(state: State, folderId: string): number {
  const own = shownIn(state, folderId, '').reduce((sum, conversation) => sum + unreadOf(state, conversation.id), 0)
  return own + shownKids(state, folderId).reduce((sum, kid) => sum + unreadIn(state, kid.id), 0)
}

export function totalUnread(state: State): number {
  const lookup = folderLookup(state)
  const kept = new Set(state.folders.flatMap((folder) => (isLiveOnly(state, folder.id) ? shownIn(state, folder.id, '') : [])).map((item) => item.id))
  return listed(state, lookup)
    .filter((conversation) => visible(state, conversation, '') || kept.has(conversation.id))
    .reduce((sum, conversation) => (mutedIn(state, lookup(conversation.id)) ? sum : sum + unreadOf(state, conversation.id)), 0)
}

export function pluginGroups(state: State): Map<string, Conversation[]> {
  const groups = new Map<string, Conversation[]>()
  for (const conversation of listed(state)) {
    if (!grouped(conversation) || conversation.plugin === undefined) continue
    if (state.prefs.pinned.includes(conversation.id) || folderOf(state, conversation.id) !== null) continue
    groups.set(conversation.plugin, [...(groups.get(conversation.plugin) ?? []), conversation])
  }
  const open = (conversation: Conversation): number => (conversation.status === 'open' ? 0 : 1)
  for (const list of groups.values()) list.sort((a, b) => open(a) - open(b) || activityOf(state, b) - activityOf(state, a) || a.id.localeCompare(b.id))
  return new Map([...groups].sort(([a], [b]) => a.localeCompare(b, state.locale)))
}
