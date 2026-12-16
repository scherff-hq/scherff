import type { ActionButton } from '@scherff/sdk'
import type { HubSession } from '../sessions/directory'
import { post } from './context'
import type { FlowDeps } from './context'

export async function handoffRows(deps: FlowDeps, s: HubSession): Promise<ActionButton[][]> {
  const conversationId = s.conversationId
  if (!deps.directory.providers.capabilitiesOf(s.machineId, s.provider).handoff || s.sessionId === undefined || conversationId === undefined) return []
  const label = deps.favorites(s.machineId).find((f) => f.path === s.cwd)?.label
  if (label === undefined) return []
  const machines = await deps.machines()
  return machines
    .filter((m) => m.id !== s.machineId && deps.isOnline(m.id) && deps.favorites(m.id).some((f) => f.label === label))
    .map((m) => [deps.records.button({ type: 'session.handoff', conversationId, target: m.id }, { code: 'handoff_button', params: { name: m.name } })])
}

export async function offlineNotice(deps: FlowDeps, s: HubSession): Promise<void> {
  const rows = await handoffRows(deps, s)
  if (rows.length === 0) return
  const name = (await deps.machines()).find((m) => m.id === s.machineId)?.name ?? s.machineId
  await post(deps, s, { author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'machine_offline', params: { machine: name } }], actions: rows })
}
