import { CHAT_PLUGIN } from '@scherff/sdk/browser'
import type { Action, Conversation, Message } from '@scherff/sdk/browser'
import type { DashboardState } from '../api/schemas'
import { data } from '../dom'
import type { Shown } from '../dom'
import { ui } from '../i18n/ui'
import type { State } from '../state'

export type ServerPanel = NonNullable<DashboardState['chat']>
export type ServerConnection = ServerPanel['connections'][number]
export type ServerChat = ServerPanel['conversations'][number]

export function isServerChat(conversation: Conversation | undefined): boolean {
  return conversation?.kind === 'plugin' && conversation.plugin === CHAT_PLUGIN
}

export function serverChatOf(state: State, conversationId: string): ServerChat | undefined {
  const conversation = state.conversations.get(conversationId)
  if (conversation?.status !== 'open' || !isServerChat(conversation)) return undefined
  return state.dashboard?.chat?.conversations.find((item) => item.conversationId === conversationId)
}

export function modelName(model: { id: string; label: string }): string {
  return model.label === '' ? model.id : model.label
}

export function serverModelName(state: State, chat: ServerChat): string {
  const connection = state.dashboard?.chat?.connections.find((item) => item.id === chat.connectionId)
  const model = connection?.models.find((item) => item.id === chat.model)
  return model === undefined ? chat.model : modelName(model)
}

export function pluginTitle(plugin: string): Shown {
  return plugin === CHAT_PLUGIN ? ui('server.group') : data(plugin)
}

export function authorName(message: Message): Shown | undefined {
  if (message.author.kind !== 'plugin') return undefined
  const { plugin } = message.author
  return plugin === CHAT_PLUGIN ? ui('server.choice') : data(plugin)
}

export function serverAction(kind: 'start' | 'stop' | 'model' | 'move' | 'close', payload: Record<string, unknown>): Action {
  return { type: 'plugin.action', plugin: CHAT_PLUGIN, kind, payload }
}
