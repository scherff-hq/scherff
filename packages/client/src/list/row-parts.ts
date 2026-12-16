import type { Conversation } from '@scherff/sdk/browser'
import { tickOf } from '../chat/tick'
import type { DeliveryTick } from '../chat/tick'
import { initials, listTime, titleOf } from '../format'
import type { Shown } from '../dom'
import type { State } from '../state'
import { lastMessageOf, unreadOf } from '../state'
import { activityOf, folderOf, isLive, mutedIn } from './model'
import { avatarClass, rowTitle, subOf } from './row-text'
import type { Sub } from './row-text'

export interface RowParts {
  unread: number
  muted: boolean
  selected: boolean
  closed: boolean
  title: string
  initials: string
  avatar: string
  sub: Sub
  time: Shown
  tick: DeliveryTick | undefined
  live: boolean
  pinned: boolean
}

export function rowPartsOf(state: State, conversation: Conversation, now: number): RowParts {
  const last = lastMessageOf(state, conversation.id)
  const sub = subOf(state, conversation)
  return {
    unread: unreadOf(state, conversation.id),
    muted: mutedIn(state, folderOf(state, conversation.id)),
    selected: state.current === conversation.id,
    closed: conversation.status === 'closed',
    title: rowTitle(state, conversation),
    initials: initials(titleOf(conversation), state.locale),
    avatar: avatarClass(conversation.id),
    sub,
    time: listTime(state.locale, activityOf(state, conversation), now),
    tick: sub.own ? tickOf(last?.delivery) : undefined,
    live: isLive(state, conversation.id),
    pinned: state.prefs.pinned.includes(conversation.id),
  }
}
