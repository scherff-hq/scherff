import type { Ulid } from '@scherff/sdk'
import type { TelegramUpdate } from '../bot/api'
import { handleTap } from './callbacks'
import { conversationKind } from './env'
import type { InboundEnv } from './env'
import { attachmentOf, handleFile, locationText } from './files'
import { ownsMessage, ownsTap } from './gate'
import { noticeStaleTopic } from './stale-topic'
import { handleEdit, handleText } from './text'
import { parseUpdate } from './updates'
import type { CallbackView, MessageView } from './updates'

export type UpdateHandler = (update: TelegramUpdate) => Promise<void>

async function topicConversation(env: InboundEnv, threadId: number | undefined): Promise<Ulid | undefined> {
  if (threadId === undefined) return undefined
  return env.ctx.refs.core('conversation', String(threadId))
}

async function onMessage(env: InboundEnv, message: MessageView): Promise<void> {
  const threadId = message.message_thread_id
  const conversationId = await topicConversation(env, threadId)
  if (threadId === undefined) return
  if (conversationId === undefined) {
    await noticeStaleTopic(env, message)
    return
  }
  const text = message.text
  if (text !== undefined && text.trim() !== '') {
    if (await env.wizard.answer(threadId, message.message_id, text)) return
    await handleText(env, message, threadId, conversationId, text)
    await env.wizard.moved(threadId)
    return
  }
  const kind = await conversationKind(env, conversationId)
  if (kind !== 'session' && kind !== 'plugin') return
  const found = attachmentOf(message)
  if (found !== undefined) {
    await handleFile(env, message, threadId, conversationId, found)
    return
  }
  const shared = kind === 'session' ? locationText(env, message) : undefined
  if (shared === undefined) return
  await handleText(env, message, threadId, conversationId, shared)
}

async function onEdit(env: InboundEnv, message: MessageView): Promise<void> {
  const threadId = message.message_thread_id
  if (threadId === undefined || message.text === undefined || (await topicConversation(env, threadId)) === undefined) return
  await handleEdit(env, message, threadId, message.text)
}

async function answer(env: InboundEnv, view: CallbackView, toast: string | undefined): Promise<void> {
  try {
    await env.api.answerCallbackQuery(view.id, toast)
  } catch (error) {
    env.ctx.log({ level: 'warn', message: 'telegram callback answer failed', data: { error: error instanceof Error ? error.message : String(error) } })
  }
}

async function onTap(env: InboundEnv, view: CallbackView): Promise<void> {
  if (!ownsTap(env, view)) {
    await answer(env, view, undefined)
    return
  }
  let toast: string | undefined
  try {
    toast = await handleTap(env, view)
  } finally {
    await answer(env, view, toast)
  }
}

export function createInbound(env: InboundEnv): UpdateHandler {
  return async (update) => {
    const incoming = parseUpdate(update)
    if (incoming === undefined) return
    if (incoming.kind === 'tap') await onTap(env, incoming.callback)
    else if (!ownsMessage(env, incoming.message)) return
    else if (incoming.kind === 'message') await onMessage(env, incoming.message)
    else await onEdit(env, incoming.message)
  }
}
