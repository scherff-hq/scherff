import type { Notification } from './api/schemas'
import { titleOf } from './format'
import { folderOf, mutedIn } from './list/model'
import type { State } from './state'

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

export function notificationCount(state: State): number {
  return open(state).length
}

export function notificationView(state: State): NotificationView {
  const items = open(state)
  const urgent = items.filter((item) => item.kind === 'control_urgent').reverse()
  const byConversation = new Map<string, Notification[]>()
  for (const item of items.filter((candidate) => candidate.kind === 'reply'))
    byConversation.set(item.conversationId, [...(byConversation.get(item.conversationId) ?? []), item])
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
