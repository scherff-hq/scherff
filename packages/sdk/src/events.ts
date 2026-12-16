import { termViewSchema } from '@scherff/protocol'
import { z } from 'zod'
import { dashboardStateSchema } from './dashboard'
import { ulidSchema } from './ids'
import { conversationSchema, messageSchema } from './model'

const stamp = { seq: z.number().int().nonnegative(), at: z.number() }

export const coreEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('conversation.opened'), ...stamp, conversation: conversationSchema }),
  z.object({ type: z.literal('conversation.updated'), ...stamp, conversation: conversationSchema }),
  z.object({ type: z.literal('conversation.closed'), ...stamp, conversation: conversationSchema }),
  z.object({ type: z.literal('conversation.reopened'), ...stamp, conversation: conversationSchema }),
  z.object({ type: z.literal('message.created'), ...stamp, message: messageSchema }),
  z.object({ type: z.literal('message.updated'), ...stamp, message: messageSchema }),
  z.object({ type: z.literal('message.deleted'), ...stamp, id: ulidSchema, conversationId: ulidSchema }),
  z.object({ type: z.literal('conversation.read'), ...stamp, conversationId: ulidSchema, messageId: ulidSchema }),
  z.object({ type: z.literal('dashboard.updated'), ...stamp, state: dashboardStateSchema }),
  z.object({ type: z.literal('term.data'), ...stamp, streamId: ulidSchema, data: z.string() }),
  z.object({ type: z.literal('term.reset'), ...stamp, streamId: ulidSchema, view: termViewSchema }),
  z.object({ type: z.literal('term.end'), ...stamp, streamId: ulidSchema }),
  z.object({ type: z.literal('session.launched'), ...stamp, ref: z.string().min(1), conversationId: ulidSchema.optional() }),
  z.object({ type: z.literal('resync'), ...stamp }),
])

export type CoreEvent = z.infer<typeof coreEventSchema>
