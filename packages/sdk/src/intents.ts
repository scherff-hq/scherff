import { z } from 'zod'
import { subagentSnapshotSchema } from '@scherff/protocol'
import { actionSchema } from './actions'
import { noticeCodeSchema, noticeParamsSchema } from './i18n/schemas'
import { SEND_FILES_MAX } from './files'
import { ulidSchema } from './ids'

const READ_MARK_MANY_MAX = 2000

export const intentSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('userMessage'),
    conversationId: ulidSchema,
    text: z.string(),
    replyTo: ulidSchema.optional(),
    clientKey: z.string().min(1).max(200).optional(),
  }),
  z.object({ type: z.literal('userEdit'), messageId: ulidSchema, text: z.string() }),
  z.object({ type: z.literal('invokeAction'), actionId: ulidSchema }),
  z.object({ type: z.literal('perform'), action: actionSchema }),
  z.object({
    type: z.literal('uploadFile'),
    conversationId: ulidSchema,
    name: z.string().min(1),
    bytes: z.instanceof(Uint8Array),
    caption: z.string().optional(),
    image: z.boolean(),
  }),
  z.object({
    type: z.literal('sendFiles'),
    conversationId: ulidSchema,
    fileIds: z.array(ulidSchema).min(1).max(SEND_FILES_MAX),
    caption: z.string().optional(),
  }),
  z.object({ type: z.literal('readMark'), conversationId: ulidSchema, messageId: ulidSchema }),
  z.object({
    type: z.literal('readMarkMany'),
    marks: z
      .array(z.object({ conversationId: ulidSchema, messageId: ulidSchema }))
      .min(1)
      .max(READ_MARK_MANY_MAX),
  }),
])

export type Intent = z.infer<typeof intentSchema>

export const issuedMachineSchema = z.object({
  machineId: z.string().min(1),
  token: z.string().min(1),
  agentPath: z.string().startsWith('/'),
  agentUrl: z.string().min(1).optional(),
})

export type IssuedMachine = z.infer<typeof issuedMachineSchema>

export const intentResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    messageId: ulidSchema.optional(),
    conversationId: ulidSchema.optional(),
    consumed: z.boolean().optional(),
    issued: issuedMachineSchema.optional(),
    subagents: subagentSnapshotSchema.optional(),
  }),
  z.object({ ok: z.literal(false), code: noticeCodeSchema, params: noticeParamsSchema.optional(), consumed: z.boolean().optional() }),
])

export type IntentResult = z.infer<typeof intentResultSchema>
