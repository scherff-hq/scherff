import { ALARM_LIST_MAX, ALARM_RUN_STATES, ALARM_STATUSES, ALARM_TITLE_MAX } from '@scherff/protocol'
import { z } from 'zod'
import { noticeCodeSchema, noticeParamsSchema } from './i18n/schemas'
import { ALARM_LIMIT_KEYS, ALARM_RUNS_FOREVER } from './alarm-limit-keys'
import { ulidSchema } from './ids'

export { ALARM_LIMIT_KEYS, ALARM_RUNS_FOREVER }

const positive = z.number().int().positive()

export const alarmLimitsSchema = z
  .object({
    lateAfterSeconds: positive,
    minIntervalMinutes: positive,
    maxActive: positive.max(ALARM_LIST_MAX),
    maxActivePerSession: positive,
    pauseAfterFailures: positive,
    awaitTimeoutSeconds: positive,
    reconnectTimeoutSeconds: positive,
    runsDays: positive.nullable(),
  })
  .refine((limits) => limits.maxActivePerSession <= limits.maxActive, {
    error: 'maxActivePerSession exceeds maxActive',
    path: ['maxActivePerSession'],
  })

export const alarmLimitsPatchSchema = z.strictObject({
  lateAfterSeconds: z.number().nullable().optional(),
  minIntervalMinutes: z.number().nullable().optional(),
  maxActive: z.number().nullable().optional(),
  maxActivePerSession: z.number().nullable().optional(),
  pauseAfterFailures: z.number().nullable().optional(),
  awaitTimeoutSeconds: z.number().nullable().optional(),
  reconnectTimeoutSeconds: z.number().nullable().optional(),
  runsDays: z
    .union([z.number(), z.literal(ALARM_RUNS_FOREVER)])
    .nullable()
    .optional(),
})

export const alarmEntrySchema = z.object({
  id: ulidSchema,
  title: z.string().min(1).max(ALARM_TITLE_MAX),
  status: z.enum(ALARM_STATUSES),
  conversationId: ulidSchema.optional(),
  target: z.enum(['conversation', 'session']),
  machineId: z.string().optional(),
  machineName: z.string().optional(),
  machineOnline: z.boolean().optional(),
  createdBy: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('user'), via: z.string() }),
    z.object({ kind: z.literal('session'), title: z.string() }),
  ]),
  schedule: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('once'), runAt: z.number().int(), timezone: z.string().optional() }),
    z.object({ kind: z.literal('cron'), cron: z.string().min(1), timezone: z.string().min(1) }),
  ]),
  nextRunAt: z.number().int().optional(),
  notifyOnFire: z.boolean(),
  archivedAt: z.number().int().nonnegative().optional(),
  lastRun: z
    .object({
      state: z.enum(ALARM_RUN_STATES),
      scheduledFor: z.number().int(),
      late: z.boolean(),
      skipped: z.number().int().nonnegative(),
      errorCode: noticeCodeSchema.optional(),
      errorParams: noticeParamsSchema.optional(),
    })
    .optional(),
})

export type AlarmLimits = z.infer<typeof alarmLimitsSchema>
export type AlarmLimitsPatch = z.infer<typeof alarmLimitsPatchSchema>
export type AlarmEntry = z.infer<typeof alarmEntrySchema>
