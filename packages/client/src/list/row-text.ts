import { providerLabelOf } from '@scherff/sdk/browser'
import type { Conversation } from '@scherff/sdk/browser'
import { ui } from '../i18n/ui'
import { titleOf } from '../format'
import { lastMessageOf } from '../state'
import type { State } from '../state'
import { isLive } from './model'
import { listPreviewOf } from './preview'

const AVATARS = 7

export function avatarClass(id: string): string {
  let sum = 0
  for (const char of id) sum += char.charCodeAt(0)
  return `av av-${String(sum % AVATARS)}`
}

export function dirLabel(cwd: string | undefined): string | undefined {
  const last = cwd
    ?.split('/')
    .filter((part) => part !== '')
    .at(-1)
  return last === undefined || last === '' ? undefined : last
}

const DEFAULT_PROVIDER = 'claude'

export function rowTitle(state: State, conversation: Conversation): string {
  const provider = conversation.provider
  if (provider === undefined || provider === DEFAULT_PROVIDER) return titleOf(conversation)
  const machine = state.dashboard?.machines.find((item) => item.id === conversation.machineId)
  return `${providerLabelOf(machine, provider)} · ${conversation.title}`
}

export interface Sub {
  draft: string | undefined
  own: boolean
  text: string
}

function ownLast(state: State, conversationId: string): boolean {
  const last = lastMessageOf(state, conversationId)
  return last?.author.kind === 'user' && last.deletedAt === undefined
}

export function subOf(state: State, conversation: Conversation): Sub {
  const draft = (state.drafts.get(conversation.id) ?? '').replace(/\s+/g, ' ').trim()
  if (draft !== '' && state.current !== conversation.id) return { draft, own: false, text: '' }
  const preview = listPreviewOf(state, conversation.id)
  if (preview !== '') return { draft: undefined, own: ownLast(state, conversation.id), text: preview }
  const live = state.dashboard?.sessions.find((session) => session.conversationId === conversation.id)
  const machine = live?.machineName ?? state.dashboard?.machines.find((item) => item.id === conversation.machineId)?.name
  const status = conversation.status === 'closed' ? ui('list.closed') : !isLive(state, conversation.id) ? undefined : ui('list.live')
  const parts = [status, machine, live?.account, dirLabel(conversation.cwd)]
  return { draft: undefined, own: false, text: parts.filter((part) => part !== undefined && part !== '').join(' · ') }
}
