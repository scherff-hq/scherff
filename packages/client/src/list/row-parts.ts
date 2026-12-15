import type { Conversation } from '@scherff/sdk/browser'
import { initials, listTime, titleOf } from '../format'
import type { Shown } from '../dom'
import type { State } from '../state'
import { unreadOf } from '../state'
import { folderOf, isLive, mutedIn } from './model'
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
  live: boolean
  pinned: boolean
}

export function rowPartsOf(state: State, conversation: Conversation, now: number): RowParts {
  return {
    unread: unreadOf(state, conversation.id),
    muted: mutedIn(state, folderOf(state, conversation.id)),
    selected: state.current === conversation.id,
    closed: conversation.status === 'closed',
    title: rowTitle(state, conversation),
    initials: initials(titleOf(conversation), state.locale),
    avatar: avatarClass(conversation.id),
    sub: subOf(state, conversation),
    time: listTime(state.locale, conversation.updatedAt, now),
    live: isLive(state, conversation.id),
    pinned: state.prefs.pinned.includes(conversation.id),
  }
}
