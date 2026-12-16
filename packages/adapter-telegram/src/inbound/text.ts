import { terminalLineOf } from '@scherff/protocol'
import type { TerminalLine } from '@scherff/protocol'
import type { Action, Intent, IntentResult, ProviderCapabilities, Ulid } from '@scherff/sdk'
import { coreOfTelegram } from '../sync/message-index'
import { findMessage } from '../sync/parked'
import { commandAction } from './commands'
import { conversationKind, sendIntent } from './env'
import type { InboundEnv } from './env'
import { unsupported } from './capability'
import { askConfirm } from './terminal-confirm'
import type { MessageView, RepliedView } from './updates'

function pointsAtScreen(replied: RepliedView): boolean {
  return replied.reply_markup?.inline_keyboard.some((row) => row.some((button) => button.callback_data?.startsWith('t:') === true)) === true
}

interface Reply {
  messageId?: Ulid
  screen: boolean
  indexedScreen: boolean
}

async function replyOf(env: InboundEnv, message: MessageView): Promise<Reply> {
  const replied = message.reply_to_message
  if (replied === undefined) return { screen: false, indexedScreen: false }
  const known = await coreOfTelegram(env.ctx, replied.message_id)
  return {
    ...(known === undefined ? {} : { messageId: known.messageId }),
    screen: pointsAtScreen(replied) || known?.screen === true,
    indexedScreen: known?.screen === true,
  }
}

async function blocked(env: InboundEnv, threadId: number, conversationId: Ulid, needs: keyof ProviderCapabilities | undefined): Promise<boolean> {
  return needs !== undefined && (await unsupported(env, threadId, conversationId, needs))
}

function needed(screen: boolean, action: Action | undefined, line: TerminalLine | undefined): keyof ProviderCapabilities | undefined {
  if (screen || action?.type === 'session.terminal' || line !== undefined) return 'terminal'
  return action?.type === 'session.subagents' ? 'subagents' : undefined
}

function replaceOf(reply: Reply): { screen?: boolean; replaceMessageId?: Ulid } {
  return reply.indexedScreen && reply.messageId !== undefined ? { screen: true, replaceMessageId: reply.messageId } : {}
}

const WIPE_SCAN = 20

async function newest(env: InboundEnv, conversationId: Ulid): Promise<Ulid | undefined> {
  return (await env.ctx.messages(conversationId, { limit: 1 }))[0]?.id
}

async function wipedBy(env: InboundEnv, conversationId: Ulid, before: Ulid | undefined, sent: IntentResult): Promise<boolean> {
  if (sent.ok && sent.messageId !== undefined) return (await findMessage(env.ctx, conversationId, sent.messageId))?.deletedAt !== undefined
  if (sent.ok) return false
  const recent = await env.ctx.messages(conversationId, { limit: WIPE_SCAN })
  return recent.some((m) => (before === undefined || m.id > before) && m.author.kind === 'user' && m.origin === 'telegram' && m.deletedAt !== undefined)
}

async function sendText(env: InboundEnv, threadId: number, intent: Extract<Intent, { type: 'userMessage' }>, telegramId: number): Promise<void> {
  const control = (await conversationKind(env, intent.conversationId)) !== 'session'
  const before = control ? await newest(env, intent.conversationId) : undefined
  const sent = await sendIntent(env, threadId, intent, telegramId)
  if (control && sent.consumed === true) {
    await env.api.deleteMessage(env.chatId, telegramId)
    return
  }
  if (!control || !(await wipedBy(env, intent.conversationId, before, sent))) return
  await env.api.deleteMessage(env.chatId, telegramId)
  if (sent.ok && sent.messageId !== undefined) await env.ctx.refs.drop('message', sent.messageId)
}

export async function handleText(env: InboundEnv, message: MessageView, threadId: number, conversationId: Ulid, text: string): Promise<void> {
  const reply = await replyOf(env, message)
  const command = text.startsWith('/') || text.startsWith('!') || text.startsWith('>') || reply.screen
  const session = command && (await conversationKind(env, conversationId)) === 'session'
  const action = session ? commandAction(text, conversationId) : undefined
  const line = session ? terminalLineOf(text) : undefined
  if (session && (await blocked(env, threadId, conversationId, needed(reply.screen, action, line)))) return
  if (session && reply.screen) {
    await sendIntent(env, threadId, { type: 'perform', action: { type: 'session.terminal', conversationId, typed: text, ...replaceOf(reply) } })
    return
  }
  if (action !== undefined) {
    await sendIntent(env, threadId, { type: 'perform', action })
    return
  }
  if (line !== undefined) {
    await askConfirm(env, threadId, conversationId, line)
    return
  }
  await sendText(
    env,
    threadId,
    {
      type: 'userMessage',
      conversationId,
      text,
      clientKey: `telegram:${String(message.message_id)}`,
      ...(reply.messageId === undefined ? {} : { replyTo: reply.messageId }),
    },
    message.message_id,
  )
}

export async function handleEdit(env: InboundEnv, message: MessageView, threadId: number, text: string): Promise<void> {
  const messageId = await env.ctx.refs.core('message', String(message.message_id))
  if (messageId === undefined) return
  await sendIntent(env, threadId, { type: 'userEdit', messageId, text })
}
