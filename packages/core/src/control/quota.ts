import type { Usage } from '@scherff/protocol'
import type { QuotaConfig } from '../config/hub-config'

interface UsageWindow {
  utilization: number
  resetsAt?: string | undefined
}

export interface QuotaLevel {
  level: 'ok' | 'warn' | 'critical'
  max: number
}

function resetOf(resetsAt: string | undefined): number {
  return resetsAt === undefined ? Number.NaN : Date.parse(resetsAt)
}

export function windowsOf(usage: Usage): UsageWindow[] {
  const general = (usage.limits ?? []).filter((l) => l.scoped !== true)
  return [usage.fiveHour, usage.sevenDay, ...general].filter((w) => w !== undefined)
}

export function quotaLevel(usages: Usage[], config: QuotaConfig, now: number): QuotaLevel {
  let max = 0
  for (const usage of usages) {
    for (const w of windowsOf(usage)) {
      if (resetOf(w.resetsAt) <= now) continue
      max = Math.max(max, w.utilization)
    }
  }
  max = Math.round(max)
  return { level: max >= config.criticalPercent ? 'critical' : max >= config.warnPercent ? 'warn' : 'ok', max }
}

export function nextReset(usages: Usage[], now: number): number | undefined {
  let next: number | undefined
  for (const usage of usages) {
    for (const w of windowsOf(usage)) {
      const at = resetOf(w.resetsAt)
      if (at > now && (next === undefined || at < next)) next = at
    }
  }
  return next
}
