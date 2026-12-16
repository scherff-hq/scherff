import { emptyDashboard, ulid } from '@scherff/sdk/testing'
import type { DashboardState } from '@scherff/sdk'

export type SessionEntry = DashboardState['sessions'][number]
export type MachineEntry = DashboardState['machines'][number]

export const CAPABILITIES = {
  accounts: true,
  usage: true,
  context: true,
  handoff: true,
  rollover: true,
  compact: true,
  terminal: true,
  resume: true,
  pastSessions: true,
  subagents: true,
  login: false,
}

export function sessionEntry(n: number, extra: Partial<SessionEntry> = {}): SessionEntry {
  return {
    conversationId: ulid(n),
    title: `Session ${String(n)}`,
    status: 'idle',
    machineId: 'box',
    machineName: 'Box',
    provider: 'claude',
    capabilities: CAPABILITIES,
    actions: [{ action: { type: 'session.close', conversationId: ulid(n), confirm: false }, label: { code: 'button_stop' } }],
    ...extra,
  }
}

export const CLAUDE_PROVIDER = { id: 'claude', label: 'Claude', capabilities: CAPABILITIES }

export function machineEntry(extra: Partial<MachineEntry> = {}): MachineEntry {
  return { id: 'box', name: 'Box', online: true, favorites: [], accounts: {}, providers: [CLAUDE_PROVIDER], ...extra }
}

export function dashboardState(extra: Partial<DashboardState> = {}): DashboardState {
  return { ...emptyDashboard, ...extra }
}
