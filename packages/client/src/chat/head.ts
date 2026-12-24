import type { Conversation } from '@scherff/sdk/browser'
import { serverChatOf, serverModelName } from '../control/server-chat'
import { statusLabel } from '../control/status'
import { dirLabel, statusParts } from '../list/row-text'
import type { State } from '../state'

export interface HeadInfo {
  sub: string
  live: boolean
}

export function headInfo(state: State, conversation: Conversation): HeadInfo {
  const chat = serverChatOf(state, conversation.id)
  if (chat !== undefined) {
    const parts = [chat.answering ? statusLabel('busy') : undefined, serverModelName(state, chat)]
    return { sub: parts.filter((part) => part !== undefined).join(' · '), live: chat.answering }
  }
  const live = state.dashboard?.sessions.find((session) => session.conversationId === conversation.id)
  const machine = live?.machineName ?? state.dashboard?.machines.find((item) => item.id === conversation.machineId)?.name
  const sub = [...statusParts(conversation, live, machine, live !== undefined), live?.account, dirLabel(conversation.cwd)]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ')
  return { sub, live: live !== undefined && live.offline !== true }
}
