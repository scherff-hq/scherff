import type { Conversation, Message } from '@scherff/sdk/browser'
import type { State } from '../state'

export function controlOf(state: State): Conversation | undefined {
  return [...state.conversations.values()].find((conversation) => conversation.kind === 'control')
}

function urgent(message: Message): boolean {
  return message.deletedAt === undefined && message.author.kind !== 'user' && (message.notify || message.actions.some((row) => row.length > 0))
}

export function controlUnread(state: State): number {
  const control = controlOf(state)
  if (control === undefined) return 0
  const readUpTo = state.readState.get(control.id)?.readUpTo ?? ''
  return (state.messages.get(control.id) ?? []).filter((message) => message.id > readUpTo && urgent(message)).length
}
