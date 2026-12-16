import type { Notification } from './api/schemas'
import type { ApiClient } from './api-client'
import { ApiFailure } from './api-client'
import { titleOf } from './format'
import { folderOf, mutedIn } from './list/model'
import { markManyReadAhead } from './state'
import type { State } from './state'

const READ_MARK_MANY_CHUNK = 2000

export interface NotificationGroup {
  conversationId: string
  title: string
  preview: string
  count: number
  latestId: string
  at: number
}

export interface NotificationView {
  urgent: Notification[]
  groups: NotificationGroup[]
}

export function notificationsOn(state: State): boolean {
  return state.prefs.notificationsEnabled !== false
}

function open(state: State): Notification[] {
  return state.notifications.filter((item) => {
    const conversation = state.conversations.get(item.conversationId)
    if (conversation === undefined) return false
    if ((state.readState.get(item.conversationId)?.readUpTo ?? '') >= item.messageId) return false
    return item.kind === 'control_urgent' || !mutedIn(state, folderOf(state, item.conversationId))
  })
}

export function notificationView(state: State): NotificationView {
  const items = open(state)
  const urgent = items.filter((item) => item.kind === 'control_urgent').reverse()
  const byConversation = new Map<string, Notification[]>()
  for (const item of items.filter((candidate) => candidate.kind === 'reply')) {
    const list = byConversation.get(item.conversationId)
    if (list === undefined) byConversation.set(item.conversationId, [item])
    else list.push(item)
  }
  const groups = [...byConversation].flatMap(([conversationId, list]) => {
    const latest = list.at(-1)
    if (latest === undefined) return []
    const conversation = state.conversations.get(conversationId)
    return [
      {
        conversationId,
        title: conversation === undefined ? latest.title : titleOf(conversation),
        preview: latest.preview,
        count: list.length,
        latestId: latest.id,
        at: latest.createdAt,
      },
    ]
  })
  return { urgent, groups: groups.sort((a, b) => b.latestId.localeCompare(a.latestId)) }
}

export function notificationCount(state: State): number {
  const view = notificationView(state)
  return view.urgent.length + view.groups.length
}

export function notificationMarks(state: State): { conversationId: string; messageId: string }[] {
  const newest = new Map<string, string>()
  for (const item of open(state)) if ((newest.get(item.conversationId) ?? '') < item.messageId) newest.set(item.conversationId, item.messageId)
  return [...newest].map(([conversationId, messageId]) => ({ conversationId, messageId }))
}

export async function markNotificationsRead(state: State, api: ApiClient): Promise<boolean> {
  const marks = notificationMarks(state)
  if (marks.length === 0) return true
  const undo = markManyReadAhead(state, marks)
  try {
    let ok = true
    for (let from = 0; from < marks.length && ok; from += READ_MARK_MANY_CHUNK) {
      ok = (await api.intent({ type: 'readMarkMany', marks: marks.slice(from, from + READ_MARK_MANY_CHUNK) })).ok
    }
    if (ok) return true
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
  }
  undo()
  return false
}
