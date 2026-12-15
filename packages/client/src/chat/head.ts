import type { Conversation } from '@scherff/sdk/browser'
import { ui } from '../i18n/ui'
import { dirLabel } from '../list/row-text'
import type { State } from '../state'

export interface HeadInfo {
  sub: string
  live: boolean
}

export function headInfo(state: State, conversation: Conversation): HeadInfo {
  const live = state.dashboard?.sessions.find((session) => session.conversationId === conversation.id)
  const machine = live?.machineName ?? state.dashboard?.machines.find((item) => item.id === conversation.machineId)?.name
  const status = conversation.status === 'closed' ? ui('list.closed') : live === undefined ? undefined : ui('list.live')
  const sub = [status, machine, live?.account, dirLabel(conversation.cwd)].filter((part) => part !== undefined && part !== '').join(' · ')
  return { sub, live: live !== undefined }
}
