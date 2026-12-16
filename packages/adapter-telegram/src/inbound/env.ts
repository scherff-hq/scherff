import { refusalText } from '@scherff/sdk'
import type { Action, AdapterContext, Intent, IntentResult, Locale, Ulid } from '@scherff/sdk'
import type { BotApi } from '../bot/api'
import { escapeHtml } from '../render/html'

interface ControlTaps {
  resolve(key: string): Promise<Action | undefined>
  ping(conversationId: string): Promise<boolean>
}

interface WizardTaps {
  tap(value: string, messageId: number | undefined): Promise<string | undefined>
  answer(threadId: number, messageId: number, text: string): Promise<boolean>
  moved(threadId: number): Promise<void>
}

export interface WebLoginTaps {
  tap(kind: string, threadId: number | undefined): Promise<string | undefined>
}

export interface InboundEnv {
  api: BotApi
  ctx: AdapterContext
  chatId: number
  ownerId: number
  locale: Locale
  now: () => number
  control: ControlTaps
  wizard: WizardTaps
  webLogin?: WebLoginTaps
}

export type Refused = Extract<IntentResult, { ok: false }>

const TOAST_LIMIT = 200

export function say(env: InboundEnv, threadId: number, text: string): Promise<number> {
  return env.api.sendMessage({ chatId: env.chatId, threadId, text: escapeHtml(text), silent: true })
}

export function toastOf(env: InboundEnv, refused: Refused): string {
  return Array.from(refusalText(env.locale, refused)).slice(0, TOAST_LIMIT).join('')
}

export async function sendIntent(env: InboundEnv, threadId: number, intent: Intent, telegramId?: number): Promise<IntentResult> {
  const result = await env.ctx.send(intent)
  if (!result.ok) {
    await say(env, threadId, refusalText(env.locale, result))
    return result
  }
  if (result.messageId !== undefined && telegramId !== undefined) await env.ctx.refs.put('message', result.messageId, String(telegramId))
  return result
}

export async function conversationKind(env: InboundEnv, conversationId: Ulid): Promise<string | undefined> {
  const all = await env.ctx.conversations()
  return all.find((conversation) => conversation.id === conversationId)?.kind
}

export function perform(env: InboundEnv, action: Action): Promise<IntentResult> {
  return env.ctx.send({ type: 'perform', action })
}

export function toastFor(env: InboundEnv, result: IntentResult): string | undefined {
  return result.ok ? undefined : toastOf(env, result)
}
