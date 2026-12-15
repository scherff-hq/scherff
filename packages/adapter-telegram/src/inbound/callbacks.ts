import { TERMINAL_KEYS } from '@scherff/protocol'
import { modeSchema, ulidSchema } from '@scherff/sdk'
import type { Mode } from '@scherff/sdk'
import type { Keyboard } from '../bot/api'
import { modeButton } from '../render/mode'
import { coreOfTelegram } from '../sync/message-index'
import { REFRESH_KEY } from '../render/terminal-keys'
import { controlTap } from '../control/taps'
import { perform, toastFor, toastOf } from './env'
import type { InboundEnv } from './env'
import { answerConfirm } from './terminal-confirm'
import type { CallbackView } from './updates'

function flipped(env: InboundEnv, view: CallbackView, mode: Mode): Keyboard | undefined {
  const rows = view.message?.reply_markup?.inline_keyboard
  if (rows === undefined) return undefined
  return rows.map((row) =>
    row.flatMap((button) => {
      if (button.callback_data?.startsWith('m:') === true) return [modeButton(env.locale, mode)]
      if (button.callback_data !== undefined) return [{ text: button.text, data: button.callback_data }]
      return button.url === undefined ? [] : [{ text: button.text, url: button.url }]
    }),
  )
}

async function changeMode(env: InboundEnv, view: CallbackView, value: string): Promise<string | undefined> {
  const mode = modeSchema.safeParse(value)
  if (!mode.success) return undefined
  const result = await perform(env, { type: 'settings.mode', mode: mode.data })
  if (!result.ok) return toastOf(env, result)
  const keyboard = flipped(env, view, mode.data)
  if (keyboard !== undefined && view.message !== undefined) await env.api.editReplyMarkup(env.chatId, view.message.message_id, keyboard)
  return undefined
}

async function terminalKey(env: InboundEnv, view: CallbackView, conversationId: string, key: string): Promise<string | undefined> {
  const parsed = ulidSchema.safeParse(conversationId)
  if (!parsed.success) return undefined
  const named = TERMINAL_KEYS.find((known) => known === key)
  if (named === undefined && key !== REFRESH_KEY) return undefined
  const keys = named === undefined ? {} : { keys: [named] }
  const shown = view.message === undefined ? undefined : await coreOfTelegram(env.ctx, view.message.message_id)
  const replace = shown?.screen === true ? { replaceMessageId: shown.messageId } : {}
  return toastFor(env, await perform(env, { type: 'session.terminal', conversationId: parsed.data, ...keys, screen: true, ...replace }))
}

async function coreButton(env: InboundEnv, value: string): Promise<string | undefined> {
  const actionId = ulidSchema.safeParse(value)
  if (!actionId.success) return undefined
  return toastFor(env, await env.ctx.send({ type: 'invokeAction', actionId: actionId.data }))
}

const CONTROL_PREFIXES = new Set(['d', 'l', 'y', 'p'])

async function confirmTap(env: InboundEnv, view: CallbackView, token: string, answer: string): Promise<string | undefined> {
  if (answer !== 'y' && answer !== 'n') return undefined
  return answerConfirm(env, token, answer === 'y', view.message?.message_id)
}

function panelTap(env: InboundEnv, view: CallbackView, kind: string): Promise<string | undefined> {
  return env.webLogin?.tap(kind, view.message?.message_thread_id) ?? Promise.resolve(undefined)
}

export function handleTap(env: InboundEnv, view: CallbackView): Promise<string | undefined> {
  const [prefix = '', first = '', second = ''] = (view.data ?? '').split(':')
  if (prefix === 'b') return coreButton(env, first)
  if (prefix === 'm') return changeMode(env, view, first)
  if (prefix === 't') return terminalKey(env, view, first, second)
  if (prefix === 'w') return env.wizard.tap(first, view.message?.message_id)
  if (prefix === 'a') return panelTap(env, view, first)
  if (prefix === 'k') return confirmTap(env, view, first, second)
  if (CONTROL_PREFIXES.has(prefix)) return controlTap(env, prefix, first)
  return Promise.resolve(undefined)
}
