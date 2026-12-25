import { USAGE_ID_MAX, USAGE_LABEL_MAX, USAGE_LIMITS_MAX, USAGE_WINDOWS } from '@scherff/protocol'
import type { Usage, UsageLimit } from '@scherff/protocol'
import { withEnv } from '../accounts/accounts'
import type { ProviderUsage } from '../config/agent-config'
import type { Exec } from '../util/exec'

export type AcpUsageResult = { loggedIn: false } | { loggedIn: true; usage: Usage | undefined }

type Window = (typeof USAGE_WINDOWS)[number]

const FULL = 100

function isWindow(value: unknown): value is Window {
  return USAGE_WINDOWS.some((window) => window === value)
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function toLimit(bucket: Record<string, unknown>, label: string | undefined): UsageLimit | undefined {
  const { id, remaining_fraction: remaining, window, reset_time: reset } = bucket
  if (typeof id !== 'string' || id.length === 0 || typeof remaining !== 'number' || !Number.isFinite(remaining)) return undefined
  const limit: UsageLimit = {
    id,
    window: isWindow(window) ? window : 'other',
    utilization: Math.min(FULL, Math.max(0, (1 - remaining) * FULL)),
  }
  if (label !== undefined) limit.label = label
  if (typeof reset === 'string' && Number.isFinite(Date.parse(reset))) limit.resetsAt = reset
  return limit
}

function groupLimits(group: unknown): UsageLimit[] {
  const raw = record(group)
  if (raw === undefined || !Array.isArray(raw.buckets)) return []
  const label = typeof raw.name === 'string' && raw.name.length > 0 ? raw.name.slice(0, USAGE_LABEL_MAX) : undefined
  const limits: UsageLimit[] = []
  for (const bucket of raw.buckets as unknown[]) {
    const parsed = record(bucket)
    const limit = parsed === undefined ? undefined : toLimit(parsed, label)
    if (limit !== undefined) limits.push(limit)
  }
  return limits
}

export function parseAntigravityUsage(out: string, code: number): AcpUsageResult {
  if (code !== 0) {
    if (/sign in/i.test(out)) return { loggedIn: false }
    throw new Error(`usage command exited ${String(code)}`)
  }
  const start = out.indexOf('{')
  if (start < 0) throw new Error('usage output has no JSON')
  const data = record(record(record(JSON.parse(out.slice(start)))?.command)?.data)
  if (data === undefined || !Array.isArray(data.groups)) throw new Error('usage output has no groups')
  const limits = (data.groups as unknown[]).flatMap(groupLimits).slice(0, USAGE_LIMITS_MAX)
  return { loggedIn: true, usage: limits.length === 0 ? undefined : { limits } }
}

const DAY_HOURS = 24
const WEEK_HOURS = 168
const MONTH_HOURS = 672

function windowOf(duration: unknown): Window {
  const match = typeof duration === 'string' ? /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(duration) : null
  if (match === null) return 'other'
  const hours = Number(match[1] ?? 0) * DAY_HOURS + Number(match[2] ?? 0)
  if (hours >= MONTH_HOURS) return 'monthly'
  if (hours === WEEK_HOURS) return 'weekly'
  if (hours === DAY_HOURS) return 'daily'
  return hours > 0 && hours < DAY_HOURS ? 'session' : 'other'
}

function meterLimits(pool: unknown): UsageLimit[] {
  const raw = record(pool)
  if (raw === undefined || typeof raw.poolId !== 'string' || !Array.isArray(raw.meters)) return []
  const name = typeof raw.label === 'string' && raw.label !== '' ? raw.label : raw.poolId
  return (raw.meters as unknown[]).flatMap((item) => {
    const meter = record(item)
    if (meter === undefined || typeof meter.meterId !== 'string' || typeof meter.usedPercent !== 'number' || !Number.isFinite(meter.usedPercent)) return []
    const limit: UsageLimit = {
      id: `${String(raw.poolId)}-${meter.meterId}`.slice(0, USAGE_ID_MAX),
      label: name.slice(0, USAGE_LABEL_MAX),
      window: windowOf(meter.window),
      utilization: Math.min(FULL, Math.max(0, meter.usedPercent)),
    }
    if (typeof meter.resetsAt === 'string' && Number.isFinite(Date.parse(meter.resetsAt))) limit.resetsAt = meter.resetsAt
    return [limit]
  })
}

export function parseCodexUsage(out: string, code: number): AcpUsageResult {
  if (code !== 0) throw new Error(`usage command exited ${String(code)}`)
  const line = out.split('\n').find((text) => text.startsWith('{'))
  const data = line === undefined ? undefined : record(JSON.parse(line))
  if (data?.loggedIn === false) return { loggedIn: false }
  if (data === undefined || !Array.isArray(data.pools)) throw new Error('usage output has no pools')
  const limits = (data.pools as unknown[]).flatMap(meterLimits).slice(0, USAGE_LIMITS_MAX)
  return { loggedIn: true, usage: limits.length === 0 ? undefined : { limits } }
}

const USAGE_FORMATS: Record<ProviderUsage['format'], (out: string, code: number) => AcpUsageResult> = {
  antigravity: parseAntigravityUsage,
  codex: parseCodexUsage,
}

export async function probeAcpUsage(usage: ProviderUsage, env: Record<string, string | undefined>, exec: Exec): Promise<AcpUsageResult> {
  const result = await exec(usage.cmd, { env: withEnv(env, { SCHERFF_TAG: undefined }), timeoutMs: usage.timeoutMs })
  return USAGE_FORMATS[usage.format](result.out, result.code)
}
