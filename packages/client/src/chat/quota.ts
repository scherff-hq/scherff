import type { DashboardState } from '../api/schemas'
import type { State } from '../state'

type Usage = NonNullable<DashboardState['machines'][number]['accounts'][string][number]['usage']>

export interface ChatQuota {
  kind: string
  label?: string
  percent: number
}

const SHOWN = 2
const FULL = 100

export function percentOf(utilization: number): number {
  return Math.max(0, Math.min(FULL, Math.round(utilization)))
}

function windowsOf(usage: Usage): ChatQuota[] {
  const own = [
    { kind: 'session', window: usage.fiveHour },
    { kind: 'weekly', window: usage.sevenDay },
  ].flatMap(({ kind, window }) => (window === undefined ? [] : [{ kind, percent: percentOf(window.utilization) }]))
  if (own.length > 0) return own
  return (usage.limits ?? [])
    .map((limit) => ({ kind: limit.window, ...(limit.label === undefined ? {} : { label: limit.label }), percent: percentOf(limit.utilization) }))
    .sort((a, b) => b.percent - a.percent)
    .slice(0, SHOWN)
}

export function chatQuota(state: State, conversationId: string): ChatQuota[] {
  const session = state.dashboard?.sessions.find((entry) => entry.conversationId === conversationId)
  if (session === undefined) return []
  const accounts = state.dashboard?.machines.find((machine) => machine.id === session.machineId)?.accounts[session.provider] ?? []
  const account = session.account === undefined ? (accounts.length === 1 ? accounts[0] : undefined) : accounts.find((entry) => entry.label === session.account)
  return account?.usage === undefined ? [] : windowsOf(account.usage)
}
