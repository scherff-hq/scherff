import type { DashboardState } from '../api/schemas'

type Level = DashboardState['quota'][string]['level']

const RANK: Record<Level, number> = { ok: 0, warn: 1, critical: 2 }

export interface QuotaSummary {
  level: Level
  max: number
}

export function summarize(dashboard: DashboardState | undefined): QuotaSummary {
  let worst: QuotaSummary = { level: 'ok', max: 0 }
  for (const quota of Object.values(dashboard?.quota ?? {})) {
    if (RANK[quota.level] > RANK[worst.level] || (quota.level === worst.level && quota.max > worst.max)) worst = quota
  }
  return worst
}
