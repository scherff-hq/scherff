import { MAX_PERMISSION_OPTIONS, PERMISSION_OPTION_NAME_MAX, permissionOptionSchema, subagentSnapshotSchema } from '@scherff/protocol'
import { z } from 'zod'
import { noticeCodeSchema, noticeParamsSchema } from './i18n/schemas'
import { ulidSchema } from './ids'

const index = z.number().int().nonnegative()

const questionOptionSchema = z.object({ label: z.string(), description: z.string().optional() })

const callSchema = z.object({
  id: z.string(),
  tool: z.string(),
  summary: z.string(),
  state: z.enum(['running', 'done', 'error']),
})

export const blockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('markdown'), text: z.string() }),
  z.object({ type: z.literal('code'), text: z.string(), lang: z.string().optional() }),
  z.object({ type: z.literal('table'), header: z.array(z.string()), rows: z.array(z.array(z.string())) }),
  z.object({
    type: z.literal('question'),
    askId: ulidSchema,
    index,
    question: z.string(),
    header: z.string().optional(),
    options: z.array(questionOptionSchema),
    multiSelect: z.boolean(),
    preview: z.string(),
    selected: z.array(index),
    answer: z.string().optional(),
  }),
  z.object({
    type: z.literal('permission'),
    permissionId: ulidSchema,
    tool: z.string(),
    description: z.string(),
    preview: z.string(),
    state: z.enum(['open', 'allowed', 'denied', 'closed']),
    note: noticeCodeSchema.optional(),
    options: z.array(permissionOptionSchema).max(MAX_PERMISSION_OPTIONS).optional(),
    chosen: z.string().max(PERMISSION_OPTION_NAME_MAX).optional(),
  }),
  z.object({ type: z.literal('quote'), text: z.string() }),
  z.object({ type: z.literal('screen'), text: z.string() }),
  z.object({ type: z.literal('status'), calls: z.array(callSchema) }),
  z.object({
    type: z.literal('file'),
    fileId: ulidSchema,
    name: z.string(),
    size: z.number().int().nonnegative(),
    mime: z.string(),
    caption: z.string().optional(),
  }),
  z.object({ type: z.literal('notice'), code: noticeCodeSchema, params: noticeParamsSchema.optional() }),
  z.object({ type: z.literal('context'), used: z.number().nonnegative(), limit: z.number().nonnegative() }),
  z.object({ type: z.literal('subagents'), snapshot: subagentSnapshotSchema, stopped: z.boolean() }),
  z.object({
    type: z.literal('held'),
    entries: z.array(z.object({ id: ulidSchema, text: z.string() })),
    stalled: z.boolean(),
    provider: z.string().min(1),
    similar: z.array(z.tuple([index, index])),
  }),
])

export type Block = z.infer<typeof blockSchema>
