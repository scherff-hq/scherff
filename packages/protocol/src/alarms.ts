import { z } from 'zod'
import { agentErrorSchema } from './errors'
import { ALARM_CRON_MAX, ALARM_CWD_MAX, ALARM_LIST_MAX, ALARM_PROMPT_MAX, ALARM_TITLE_MAX, ALARM_WHEN_MAX, ALARM_ZONE_MAX } from './limits'

export const ALARM_STATUSES = ['active', 'paused', 'done', 'cancelled'] as const
export const ALARM_RUN_STATES = ['pending', 'waiting', 'delivering', 'delivered', 'failed', 'interrupted', 'superseded', 'missed'] as const

export type AlarmStatus = (typeof ALARM_STATUSES)[number]
export type AlarmRunState = (typeof ALARM_RUN_STATES)[number]

const when = z.string().min(1).max(ALARM_WHEN_MAX)
const zone = z.string().min(1).max(ALARM_ZONE_MAX)
const title = z.string().min(1).max(ALARM_TITLE_MAX)
const id = z.string().min(1)

export const alarmWhenSchema = z.union([
  z.strictObject({ in: when }),
  z.strictObject({ at: when, timezone: zone.optional() }),
  z.strictObject({ cron: z.string().min(1).max(ALARM_CRON_MAX), timezone: zone.optional() }),
])

export const alarmTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('self') }),
  z.strictObject({
    kind: z.literal('new'),
    machineId: z.string().min(1).optional(),
    cwd: z.string().min(1).max(ALARM_CWD_MAX),
    provider: z.string().min(1).optional(),
    accountId: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
  }),
])

export const alarmOpSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('create'),
    when: alarmWhenSchema,
    prompt: z.string().min(1).max(ALARM_PROMPT_MAX),
    title: title.optional(),
    target: alarmTargetSchema.optional(),
    notify: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('list') }),
  z.strictObject({ kind: z.literal('cancel'), id }),
  z.strictObject({ kind: z.literal('pause'), id }),
  z.strictObject({ kind: z.literal('resume'), id }),
])

export const alarmSummarySchema = z.object({
  id,
  title,
  recurrence: z.string().min(1).max(ALARM_CRON_MAX),
  state: z.enum(ALARM_STATUSES),
  nextRunAt: z.number().int().optional(),
  nextRunLocal: z.string().optional(),
  timezone: zone.optional(),
})

export const alarmResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), alarm: alarmSummarySchema }),
  z.object({ kind: z.literal('done'), alarm: alarmSummarySchema }),
  z.object({ kind: z.literal('list'), alarms: z.array(alarmSummarySchema).max(ALARM_LIST_MAX) }),
])

export const alarmOutcomeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: alarmResultSchema }),
  z.object({ ok: z.literal(false), error: agentErrorSchema }),
])

const requestId = z.string().min(1)

export const alarmRequestSchema = z.object({ type: z.literal('alarmRequest'), requestId, tag: z.string().min(1), op: alarmOpSchema })

export const alarmReplySchema = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('alarmReply'), requestId, ok: z.literal(true), data: alarmResultSchema }),
  z.object({ type: z.literal('alarmReply'), requestId, ok: z.literal(false), error: agentErrorSchema }),
])

export type AlarmWhen = z.infer<typeof alarmWhenSchema>
export type AlarmTargetRequest = z.infer<typeof alarmTargetSchema>
export type AlarmOp = z.infer<typeof alarmOpSchema>
export type AlarmSummary = z.infer<typeof alarmSummarySchema>
export type AlarmResult = z.infer<typeof alarmResultSchema>
export type AlarmOutcome = z.infer<typeof alarmOutcomeSchema>
export type AlarmRequest = z.infer<typeof alarmRequestSchema>
export type AlarmReply = z.infer<typeof alarmReplySchema>
