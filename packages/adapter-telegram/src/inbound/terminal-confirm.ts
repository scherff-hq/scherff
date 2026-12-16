import { randomUUID } from 'node:crypto'
import { isSingleLine } from '@scherff/protocol'
import type { TerminalLine } from '@scherff/protocol'
import { t } from '@scherff/sdk'
import type { Ulid } from '@scherff/sdk'
import { z } from 'zod'
import { ui } from '../i18n/ui'
import { clipEscaped, escapeHtml } from '../render/html'
import { say, toastOf } from './env'
import type { InboundEnv } from './env'

const PREFIX = 'confirm:'
const ECHO_MAX = 500
const KEEP_MS = 60 * 60 * 1000

const pendingSchema = z.object({ conversationId: z.string(), kind: z.enum(['run', 'typed']), line: z.string(), at: z.number() })

async function prune(env: InboundEnv): Promise<void> {
  for (const entry of await env.ctx.kv.list(PREFIX)) {
    const parsed = pendingSchema.safeParse(entry.value)
    if (!parsed.success || env.now() - parsed.data.at > KEEP_MS) await env.ctx.kv.delete(entry.key)
  }
}

export async function askConfirm(env: InboundEnv, threadId: number, conversationId: Ulid, input: TerminalLine): Promise<void> {
  if (input.kind === 'empty' || !isSingleLine(input.line)) {
    await say(env, threadId, t(env.locale, 'terminal_one_line'))
    return
  }
  await prune(env)
  const token = randomUUID().slice(0, 8)
  await env.ctx.kv.put(`${PREFIX}${token}`, { conversationId, kind: input.kind, line: input.line, at: env.now() })
  const run = input.kind === 'run'
  await env.api.sendMessage({
    chatId: env.chatId,
    threadId,
    silent: true,
    text: `${escapeHtml(ui(env.locale, run ? 'terminal.confirm_run' : 'terminal.confirm_type'))}\n<pre>${clipEscaped(input.line, ECHO_MAX)}</pre>`,
    keyboard: [
      [
        { text: ui(env.locale, run ? 'button.run' : 'button.type'), data: `k:${token}:y` },
        { text: ui(env.locale, 'button.cancel'), data: `k:${token}:n` },
      ],
    ],
  })
}

export async function answerConfirm(env: InboundEnv, token: string, yes: boolean, cardId: number | undefined): Promise<string | undefined> {
  const key = `${PREFIX}${token}`
  const pending = pendingSchema.safeParse(await env.ctx.kv.get(key))
  if (!pending.success) return undefined
  const { conversationId, kind, line } = pending.data
  if (!yes) {
    await env.ctx.kv.delete(key)
    if (cardId !== undefined) {
      const text = escapeHtml(t(env.locale, 'terminal_cancelled', { text: '' }).trimEnd())
      await env.api.editMessageText({ chatId: env.chatId, messageId: cardId, text: `${text} <code>${clipEscaped(line, ECHO_MAX)}</code>`, keyboard: null })
    }
    return undefined
  }
  const result = await env.ctx.send({
    type: 'perform',
    action: { type: 'session.terminal', conversationId, ...(kind === 'run' ? { run: line } : { typed: line }) },
  })
  if (!result.ok) return toastOf(env, result)
  await env.ctx.kv.delete(key)
  if (cardId !== undefined) await env.api.deleteMessage(env.chatId, cardId)
  return undefined
}
