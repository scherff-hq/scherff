import { ALARM_RUNS_FOREVER, alarmLimitsSchema } from '@scherff/sdk'
import type { AlarmLimits, AlarmLimitsPatch } from '@scherff/sdk'
import { limitsOf } from '../config/hub-config'
import type { AlarmsConfig } from '../config/hub-config'
import { refuse } from '../input/common'
import type { Refusal } from '../input/common'
import type { AlarmRepo } from '../store/alarms'

export type LimitsSource = () => Promise<AlarmLimits>

function effective(config: AlarmsConfig, overrides: AlarmLimitsPatch) {
  const present = Object.entries(overrides).filter(([, value]) => value !== null && value !== undefined)
  const values = Object.fromEntries(present.map(([key, value]) => [key, value === ALARM_RUNS_FOREVER ? null : value]))
  return alarmLimitsSchema.safeParse({ ...limitsOf(config), ...values })
}

export function limitsSource(repo: AlarmRepo, config: AlarmsConfig): LimitsSource {
  return async () => {
    const checked = effective(config, await repo.limitOverrides())
    if (!checked.success) throw new Error(`stored alarm limits are invalid: ${checked.error.message}`)
    return checked.data
  }
}

export async function applyLimitPatch(repo: AlarmRepo, config: AlarmsConfig, patch: AlarmLimitsPatch): Promise<AlarmLimits | Refusal> {
  const merged: AlarmLimitsPatch = { ...(await repo.limitOverrides()), ...patch }
  const checked = effective(config, merged)
  if (!checked.success) return refuse('alarm_bad_limits', { field: String(checked.error.issues[0]?.path[0] ?? 'limits') })
  await repo.setLimitOverrides(merged)
  return checked.data
}

export async function dropUnfitOverrides(repo: AlarmRepo, config: AlarmsConfig): Promise<string[]> {
  const overrides = await repo.limitOverrides()
  const dropped: string[] = []
  const stored = (): string[] =>
    Object.entries(overrides)
      .filter(([key, value]) => value !== null && value !== undefined && !dropped.includes(key))
      .map(([key]) => key)
  for (;;) {
    const checked = effective(config, { ...overrides, ...Object.fromEntries(dropped.map((key) => [key, null])) })
    if (checked.success) break
    const issue = String(checked.error.issues[0]?.path[0])
    const field = stored().includes(issue) ? issue : stored()[0]
    if (field === undefined) throw new Error(`alarm limits in hub.json are invalid: ${checked.error.message}`)
    dropped.push(field)
  }
  if (dropped.length > 0) await repo.setLimitOverrides({ ...overrides, ...Object.fromEntries(dropped.map((key) => [key, null])) })
  return dropped
}
