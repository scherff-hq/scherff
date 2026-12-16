import type { HubSession } from '../sessions/directory'
import type { FlowDeps } from './context'

export async function markAnswered(deps: FlowDeps, s: HubSession): Promise<void> {
  if (s.conversationId === undefined) return
  await deps.records.markAnswered(s.conversationId)
}
