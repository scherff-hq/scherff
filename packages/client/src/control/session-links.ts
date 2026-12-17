import type { Conversation } from '@scherff/sdk/browser'
import type { AlarmEntry, DashboardState, JobEntry } from '../api/schemas'
import { ui } from '../i18n/ui'

export type { SubagentSnapshot } from '@scherff/protocol'

export function chainOf(conversations: Map<string, Conversation>, id: string): Set<string> {
  const chain = new Set<string>()
  let current: string | undefined = id
  while (current !== undefined && !chain.has(current)) {
    chain.add(current)
    current = conversations.get(current)?.rolledFrom
  }
  return chain
}

export interface SessionLinks {
  jobs: JobEntry[]
  alarms: AlarmEntry[]
}

export function sessionLinks(dashboard: DashboardState | undefined, conversations: Map<string, Conversation>, id: string): SessionLinks {
  const chain = chainOf(conversations, id)
  return {
    jobs: (dashboard?.jobs ?? []).filter((job) => job.conversationId !== undefined && chain.has(job.conversationId)),
    alarms: (dashboard?.alarms ?? []).filter((alarm) => alarm.conversationId !== undefined && chain.has(alarm.conversationId)),
  }
}

export function linksChip(links: SessionLinks, agents: number | null | undefined): string {
  const jobs = links.jobs.filter((job) => job.archivedAt === undefined).length
  const alarms = links.alarms.filter((alarm) => alarm.archivedAt === undefined).length
  if (agents === undefined) return ui('session.chip_short', { jobs, alarms })
  return agents === null ? ui('session.chip_pending', { jobs, alarms }) : ui('session.chip', { jobs, alarms, agents })
}
