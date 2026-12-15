import { expect } from 'bun:test'
import { ulid } from '@scherff/sdk/testing'
import type { Conversation, Message } from '@scherff/sdk'
import { waitFor } from './fake-bot'
import { mirrorRig, threaded } from './mirror-rig'
import type { MirrorRig } from './mirror-rig'

const OWNER = 1
const CHAT = -100

let nextId = 5000

export interface InboundRig extends MirrorRig {
  conversation: Conversation
  thread: number
  send(update: Record<string, unknown>): Promise<void>
}

export function owner(thread: number | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    message: {
      message_id: ++nextId,
      from: { id: OWNER },
      chat: { id: CHAT },
      ...(thread === undefined ? {} : { message_thread_id: thread }),
      ...extra,
    },
  }
}

export function edited(thread: number, messageId: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { edited_message: { message_id: messageId, from: { id: OWNER }, chat: { id: CHAT }, message_thread_id: thread, ...extra } }
}

export function tap(data: string, extra: Record<string, unknown> = {}, from = OWNER, chat = CHAT): Record<string, unknown> {
  return {
    callback_query: {
      id: `cb-${String(++nextId)}`,
      from: { id: from },
      data,
      message: { message_id: 900, chat: { id: chat }, message_thread_id: 601, ...extra },
    },
  }
}

export async function inboundRig(conversationNumber = 1, extra: Partial<Conversation> = {}): Promise<InboundRig> {
  const rig = await mirrorRig()
  const conversation = await threaded(rig.core, conversationNumber, undefined, extra)
  const thread = 600 + conversationNumber
  rig.core.reply = (intent) =>
    intent.type === 'userMessage' || intent.type === 'uploadFile' ? { ok: true, messageId: ulid(699 + rig.core.sent.length) } : { ok: true }
  return {
    ...rig,
    conversation,
    thread,
    async send(update) {
      const base = offsetOf(rig)
      rig.bot.push(update)
      await waitFor(() => offsetOf(rig) > base, 'update handled')
    },
  }
}

function offsetOf(rig: MirrorRig): number {
  const value = rig.core.rigged.store.get('offset')
  return typeof value === 'number' ? value : 0
}

export function coreMessage(n: number, conversationId: string, extra: Partial<Message> = {}): Message {
  return {
    id: ulid(n),
    conversationId,
    author: { kind: 'session' },
    blocks: [{ type: 'markdown', text: 'x' }],
    actions: [],
    notify: false,
    createdAt: n,
    ...extra,
  }
}

export function sentText(rig: MirrorRig): string[] {
  return rig.bot.of('sendMessage').map((call) => String(call.params.text))
}
export const anyKey = expect.any(String) as string
