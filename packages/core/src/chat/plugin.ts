import { CHAT_PLUGIN } from '@scherff/sdk'
import type { ChatPanel, HubPlugin, IntentResult, PluginActionHandler, PluginHandle, Ulid } from '@scherff/sdk'
import type { z } from 'zod'
import { refuse } from '../input/common'
import { Chats } from './chats'
import type { ChatDeps } from './deps'
import { moveChat } from './move'
import { payloads } from './payloads'
import type { Chat } from './state'

export type ChatPlugin = HubPlugin & { panel(): Promise<ChatPanel> }

function invalid(field: string): IntentResult {
  return refuse('invalid_command', { field })
}

function parsed<S extends z.ZodType>(schema: S, run: (input: z.infer<S>) => Promise<IntentResult> | IntentResult): PluginActionHandler {
  return (payload) => {
    const result = schema.safeParse(payload)
    return result.success ? run(result.data) : invalid(String(result.error.issues[0]?.path[0] ?? 'payload'))
  }
}

function actionsOf(chats: Chats, plugin: PluginHandle): Record<string, PluginActionHandler> {
  const held = <T extends { conversationId: Ulid }>(input: T, run: (chat: Chat, input: T) => Promise<IntentResult> | IntentResult) => {
    const chat = chats.find(input.conversationId)
    return chat === undefined ? invalid('conversationId') : run(chat, input)
  }
  return {
    start: parsed(payloads.start, ({ connectionId, model, name }) => chats.start(connectionId, model, name)),
    stop: parsed(payloads.of, (input) => held(input, (chat) => chats.halt(chat))),
    retry: parsed(payloads.of, (input) => held(input, (chat) => chats.retry(chat))),
    close: parsed(payloads.of, (input) => held(input, (chat) => chats.close(chat))),
    model: parsed(payloads.model, (input) => held(input, (chat) => chats.choose(chat, input.connectionId, input.model))),
    move: parsed(payloads.move, (input) => held(input, (chat) => moveChat(chats, chat, plugin, input))),
  }
}

export function createChatPlugin(deps: ChatDeps): ChatPlugin {
  const chats = new Chats(deps)
  let unsubscribe: (() => void) | undefined
  return {
    id: CHAT_PLUGIN,
    async start({ plugin }) {
      await chats.load()
      unsubscribe = deps.connections.onChange(() => {
        chats.catalog.refresh()
      })
      plugin.actions(actionsOf(chats, plugin))
      plugin.hooks({
        onUserMessage: (conversation, text) => chats.said(conversation, text),
        onUserFile: (conversation, file, caption) => chats.sent(conversation, file, caption),
      })
    },
    async stop() {
      unsubscribe?.()
      await chats.stop()
    },
    panel: () => chats.panel(),
  }
}
