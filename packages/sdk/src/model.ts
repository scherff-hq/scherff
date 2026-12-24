import { TITLE_SOURCES } from '@scherff/protocol'
import { z } from 'zod'
import { actionButtonSchema } from './actions'
import { blockSchema } from './blocks'
import { ulidSchema } from './ids'
import { CHAT_PLUGIN } from './chat-plugin'

export const CONVERSATION_KINDS = ['session', 'control', 'plugin'] as const

export const conversationSchema = z.object({
  id: ulidSchema,
  kind: z.enum(CONVERSATION_KINDS),
  title: z.string(),
  titleSource: z.enum(TITLE_SOURCES).optional(),
  rolledFrom: ulidSchema.optional(),
  status: z.enum(['open', 'closed']),
  machineId: z.string().optional(),
  cwd: z.string().optional(),
  sessionId: z.string().optional(),
  provider: z.string().min(1).optional(),
  plugin: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

export type Conversation = z.infer<typeof conversationSchema>

export { providerCapabilitiesSchema, type ProviderCapabilities } from '@scherff/protocol'

export const authorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('session') }),
  z.object({ kind: z.literal('system') }),
  z.object({ kind: z.literal('plugin'), plugin: z.string().min(1) }),
])

export type Author = z.infer<typeof authorSchema>

export const messageSchema = z.object({
  id: ulidSchema,
  conversationId: ulidSchema,
  author: authorSchema,
  blocks: z.array(blockSchema),
  actions: z.array(z.array(actionButtonSchema)),
  notify: z.boolean(),
  replyTo: ulidSchema.optional(),
  origin: z.string().min(1).optional(),
  delivery: z
    .enum(['stored', 'delivered', 'read'])
    .catch((ctx) => {
      console.warn('unknown message delivery state read as delivered', ctx.value)
      return 'delivered'
    })
    .optional(),
  editedAt: z.number().optional(),
  deletedAt: z.number().optional(),
  createdAt: z.number(),
})

export type Message = z.infer<typeof messageSchema>

export { CHAT_PLUGIN }

function isChatAnswer(message: Pick<Message, 'author'>): boolean {
  return message.author.kind === 'plugin' && message.author.plugin === CHAT_PLUGIN
}

export function isUnfinishedChatAnswer(message: Pick<Message, 'author' | 'notify'>): boolean {
  return isChatAnswer(message) && !message.notify
}

export function isFinishedChatAnswer(message: Pick<Message, 'author' | 'notify'>): boolean {
  return isChatAnswer(message) && message.notify
}

export const fileRefSchema = z.object({
  fileId: ulidSchema,
  name: z.string(),
  size: z.number().int().nonnegative(),
  mime: z.string(),
})

export type FileRef = z.infer<typeof fileRefSchema>
