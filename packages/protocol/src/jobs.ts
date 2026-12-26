import { z } from 'zod'
import { agentErrorSchema } from './errors'
import { JOB_COMMAND_MAX, JOB_HOST_MAX, JOB_ID_MAX, JOB_LIST_MAX, JOB_NAME_MAX, JOB_PATH_MAX, JOB_PATTERN_MAX, JOB_TAG_MAX, JOB_TEXT_MAX } from './limits'

export const JOB_STATES = ['running', 'finished', 'failed', 'died', 'stopped'] as const
export const JOB_PATTERN_KEYS = ['done', 'fail', 'diff', 'current'] as const
export const JOB_END_REASONS = ['incomplete', 'lost'] as const

export type JobState = (typeof JOB_STATES)[number]
export type JobPatternKey = (typeof JOB_PATTERN_KEYS)[number]

const path = z.string().min(1).max(JOB_PATH_MAX)
const pattern = z.string().min(1).max(JOB_PATTERN_MAX)
const count = z.number().int().nonnegative()
const time = z.number().int().nonnegative()
const name = z.string().min(1).max(JOB_NAME_MAX)
const positive = z.number().int().positive()
const hostName = z.string().min(1).max(JOB_HOST_MAX)
const sshHost = hostName.regex(/^[A-Za-z0-9_][A-Za-z0-9_.@:-]*$/)
const amount = z.number().nonnegative()

export const jobPatternsSchema = z.strictObject({
  done: pattern.optional(),
  fail: pattern.optional(),
  diff: pattern.optional(),
  current: pattern.optional(),
})

export const jobTransferSchema = z.strictObject({ from: path, to: path })

const startOpSchema = z
  .strictObject({
    kind: z.literal('start'),
    name,
    command: z.string().min(1).max(JOB_COMMAND_MAX).optional(),
    transfer: jobTransferSchema.optional(),
    host: sshHost.optional(),
    cwd: path.optional(),
    total: positive.optional(),
    silenceMinutes: positive.optional(),
  })
  .refine((op) => (op.command === undefined) !== (op.transfer === undefined), { error: 'give exactly one of command and transfer' })
  .refine((op) => op.transfer === undefined || op.total === undefined, { error: 'total counts items and does not go with a transfer' })

export const jobOpSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('watch'),
    name: z.string().min(1).max(JOB_NAME_MAX),
    logPath: path,
    pid: z.number().int().positive().optional(),
    total: z.number().int().positive().optional(),
    patterns: jobPatternsSchema.optional(),
    resultPath: path.optional(),
    silenceMinutes: z.number().int().positive().optional(),
  }),
  z.strictObject({ kind: z.literal('stop'), id: z.string().min(1) }),
  z.strictObject({ kind: z.literal('list') }),
  startOpSchema,
])

export const jobProgressShape = {
  name: z.string().min(1).max(JOB_NAME_MAX),
  state: z.enum(JOB_STATES),
  done: count,
  fail: count,
  diff: count,
  total: z.number().int().positive().optional(),
  current: z.string().max(JOB_TEXT_MAX).optional(),
  exitCode: z.number().int().optional(),
  reason: z.enum(JOB_END_REASONS).optional(),
  unreachable: z.boolean().optional(),
  host: hostName.optional(),
  transfer: z.object({ bytes: amount, total: amount, rate: amount }).optional(),
}

export const jobSnapshotSchema = z.object({
  id: z.string().min(1).max(JOB_ID_MAX),
  tag: z.string().min(1).max(JOB_TAG_MAX),
  ...jobProgressShape,
  logPath: path,
  resultPath: path.optional(),
  resultReady: z.boolean().optional(),
  pid: z.number().int().positive().optional(),
  silent: z.boolean(),
  startedAt: time,
  activityAt: time,
  updatedAt: time,
  endedAt: time.optional(),
})

export const jobResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('watching'), job: jobSnapshotSchema }),
  z.object({ kind: z.literal('stopped'), job: jobSnapshotSchema }),
  z.object({ kind: z.literal('list'), jobs: z.array(jobSnapshotSchema).max(JOB_LIST_MAX), hubError: agentErrorSchema.optional() }),
  z.object({
    kind: z.literal('started'),
    id: z.string().min(1).max(JOB_ID_MAX),
    name,
    logPath: path,
    host: hostName.optional(),
  }),
])

export const jobOutcomeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: jobResultSchema }),
  z.object({ ok: z.literal(false), error: agentErrorSchema }),
])

export const jobUpdateSchema = z.object({ type: z.literal('jobUpdate'), job: jobSnapshotSchema })

export const jobTicketOpSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), name, host: sshHost.optional(), total: positive.optional(), silenceMinutes: positive.optional() }),
  z.strictObject({ kind: z.literal('list') }),
  z.strictObject({ kind: z.literal('stop'), id: z.string().min(1).max(JOB_ID_MAX), discard: z.literal(true).optional() }),
])

export const jobTicketResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('opened'), id: z.string().min(1).max(JOB_ID_MAX), token: z.string().min(1) }),
  z.object({ kind: z.literal('list'), jobs: z.array(jobSnapshotSchema).max(JOB_LIST_MAX) }),
  z.object({ kind: z.literal('stopped'), job: jobSnapshotSchema }),
])

const requestId = z.string().min(1)

export const jobTicketRequestSchema = z.object({ type: z.literal('jobTicketRequest'), requestId, tag: z.string().min(1), op: jobTicketOpSchema })

export const jobTicketReplySchema = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('jobTicketReply'), requestId, ok: z.literal(true), data: jobTicketResultSchema }),
  z.object({ type: z.literal('jobTicketReply'), requestId, ok: z.literal(false), error: agentErrorSchema }),
])

export type JobPatterns = z.infer<typeof jobPatternsSchema>
export type JobOp = z.infer<typeof jobOpSchema>
export type JobSnapshot = z.infer<typeof jobSnapshotSchema>
export type JobResult = z.infer<typeof jobResultSchema>
export type JobOutcome = z.infer<typeof jobOutcomeSchema>
export type JobUpdate = z.infer<typeof jobUpdateSchema>
export type JobTicketOp = z.infer<typeof jobTicketOpSchema>
export type JobTicketResult = z.infer<typeof jobTicketResultSchema>
export type JobTicketRequest = z.infer<typeof jobTicketRequestSchema>
export type JobTicketReply = z.infer<typeof jobTicketReplySchema>
