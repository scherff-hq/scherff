import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ALARM_TITLE_MAX, MAX_SYNC_TIMEOUT_S } from '@scherff/protocol'
import { alarmLimitsSchema, LOCALES, type AlarmLimits } from '@scherff/sdk'
import { z } from 'zod'

const SECURE_PROTOCOL = 'https:'
const DATABASE_URL = /^(postgres(ql)?:\/\/|sqlite:|file:|:memory:$)/i

export const PLUGIN_SESSION_START_TIMEOUT_MAX_S = 3600
export const MACHINE_GRACE_MAX_S = 3600

const days = z.number().int().positive().nullable()

export const retentionConfigSchema = z.object({
  messagesDays: days.default(60),
  filesDays: days.default(60),
  transcriptsDays: days.default(60),
  eventsDays: days.default(7),
})

export const idleConfigSchema = z
  .object({
    closeMinutes: z.number().int().positive(),
    warnMinutes: z.number().int().positive(),
  })
  .refine((idle) => idle.warnMinutes < idle.closeMinutes, { error: 'idle.warnMinutes must be less than idle.closeMinutes' })

export const queueConfigSchema = z.object({
  maxEntries: z.number().int().positive().default(10),
  previewChars: z.number().int().positive().default(80),
})

export const quotaConfigSchema = z
  .object({
    warnPercent: z.number().min(0).max(100).default(80),
    criticalPercent: z.number().min(0).max(100).default(95),
  })
  .refine((q) => q.warnPercent < q.criticalPercent, {
    error: (issue) => {
      const q = issue.input as { warnPercent: number; criticalPercent: number }
      return `quota.warnPercent (${String(q.warnPercent)}) must be less than quota.criticalPercent (${String(q.criticalPercent)}); unset values default to warnPercent 80 and criticalPercent 95, so set both or keep the one you set between them`
    },
  })

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  } catch {
    return false
  }
}

export const alarmsConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    timezone: z.string().refine(isTimeZone, { error: 'alarms.timezone must be an IANA time zone name' }).optional(),
    sweepSeconds: z.number().int().positive().default(60),
    titleChars: z.number().int().positive().max(ALARM_TITLE_MAX).default(40),
    lateAfterSeconds: z.number().default(60),
    minIntervalMinutes: z.number().default(5),
    maxActive: z.number().default(100),
    maxActivePerSession: z.number().default(10),
    pauseAfterFailures: z.number().default(5),
    awaitTimeoutSeconds: z.number().default(600),
    reconnectTimeoutSeconds: z.number().default(120),
    runsDays: z.number().nullable().default(60),
  })
  .superRefine((config, ctx) => {
    const checked = alarmLimitsSchema.safeParse(limitsOf(config))
    if (checked.success) return
    for (const issue of checked.error.issues) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: `alarms.${issue.path.join('.') || 'limits'}: ${issue.message}` })
    }
  })

export const jobsConfigSchema = z.object({
  burstSeconds: z.number().int().positive().default(60),
  keepDays: z.number().int().positive().default(30),
  contactLostSeconds: z.number().int().positive().default(180),
  ticketDays: z.number().int().positive().default(7),
  silenceMinutes: z.number().int().positive().default(30),
  checkSeconds: z.number().int().positive().default(30),
})

export const adapterEntrySchema = z.object({
  module: z.string().min(1),
  options: z.record(z.string(), z.unknown()).optional(),
})

const databaseSchema = z.object({
  url: z.string().refine((url) => DATABASE_URL.test(url), {
    error: 'must start with postgres://, postgresql://, sqlite:, sqlite://, file: or be :memory:',
  }),
})

export const hubConfigSchema = z.object({
  port: z.number().int().min(0).max(65_535).default(7787),
  hostname: z.string().min(1).default('127.0.0.1'),
  path: z
    .string()
    .refine((path) => path.startsWith('/'), { error: 'must start with /' })
    .default('/agent'),
  publicOrigin: z.url({ protocol: /^https?$/ }).optional(),
  locale: z.enum(LOCALES).default('en'),
  database: databaseSchema.optional(),
  syncTimeoutSeconds: z
    .number()
    .int()
    .positive()
    .max(MAX_SYNC_TIMEOUT_S, { error: `syncTimeoutSeconds must be at most ${String(MAX_SYNC_TIMEOUT_S)}` })
    .optional(),
  pluginSessionStartTimeoutSeconds: z
    .number()
    .int()
    .positive()
    .max(PLUGIN_SESSION_START_TIMEOUT_MAX_S, { error: `pluginSessionStartTimeoutSeconds must be at most ${String(PLUGIN_SESSION_START_TIMEOUT_MAX_S)}` })
    .default(300),
  machineGraceSeconds: z
    .number()
    .int()
    .nonnegative()
    .max(MACHINE_GRACE_MAX_S, { error: `machineGraceSeconds must be at most ${String(MACHINE_GRACE_MAX_S)}` })
    .default(60),
  idle: idleConfigSchema.optional(),
  queue: queueConfigSchema.prefault({}),
  quota: quotaConfigSchema.prefault({}),
  retention: retentionConfigSchema.prefault({}),
  alarms: alarmsConfigSchema.prefault({}),
  jobs: jobsConfigSchema.prefault({}),
  adapters: z.array(adapterEntrySchema).default([]),
  plugins: z.array(adapterEntrySchema).default([]),
})

export type RetentionConfig = z.infer<typeof retentionConfigSchema>
export type QueueConfig = z.infer<typeof queueConfigSchema>
export type QuotaConfig = z.infer<typeof quotaConfigSchema>
export type AlarmsConfig = z.infer<typeof alarmsConfigSchema>
export type JobsConfig = z.infer<typeof jobsConfigSchema>
export type AdapterEntry = z.infer<typeof adapterEntrySchema>
export type PluginEntry = AdapterEntry

export interface HubConfig extends Omit<z.infer<typeof hubConfigSchema>, 'database'> {
  database: { url: string }
}

export function agentUrlOf(config: Pick<HubConfig, 'path' | 'publicOrigin'>): string | undefined {
  if (config.publicOrigin === undefined) return undefined
  const { protocol, host } = new URL(config.publicOrigin)
  return `${protocol === SECURE_PROTOCOL ? 'wss' : 'ws'}://${host}${config.path}`
}

export function limitsOf(config: AlarmsConfig): AlarmLimits {
  return {
    lateAfterSeconds: config.lateAfterSeconds,
    minIntervalMinutes: config.minIntervalMinutes,
    maxActive: config.maxActive,
    maxActivePerSession: config.maxActivePerSession,
    pauseAfterFailures: config.pauseAfterFailures,
    awaitTimeoutSeconds: config.awaitTimeoutSeconds,
    reconnectTimeoutSeconds: config.reconnectTimeoutSeconds,
    runsDays: config.runsDays,
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function loadHubConfig(home: string): HubConfig {
  const file = join(home, 'hub.json')
  let raw: unknown = {}
  if (existsSync(file)) {
    const mode = statSync(file).mode & 0o777
    if (mode & 0o077) {
      throw new Error(`hub config ${file} is accessible by other users (mode ${mode.toString(8)}); run chmod 600 ${file}`)
    }
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      throw new Error(`invalid hub config ${file}: ${errorText(e)}`, { cause: e })
    }
  }
  const parsed = hubConfigSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '-'} ${i.message}`).join('; ')
    throw new Error(`invalid hub config ${file}: ${issues}`)
  }
  return { ...parsed.data, database: parsed.data.database ?? { url: `sqlite:${join(home, 'hub.db')}` } }
}
