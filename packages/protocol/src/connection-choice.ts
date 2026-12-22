import type { AccountApi, ConnectionModel } from './connections'
import { agentErrorCodeSchema, type AgentErrorCode } from './errors'

export type ConnectionChoice = { model: ConnectionModel } | { refusal: AgentErrorCode }

export function chooseConnectionModel(api: AccountApi | undefined, wanted: string | undefined): ConnectionChoice | undefined {
  if (api?.kind !== 'gemini' && api?.kind !== 'openai') return undefined
  const model = api.models.find((m) => m.id === wanted) ?? (api.models.length === 1 ? api.models[0] : undefined)
  if (model !== undefined) return { model }
  const unread = api.models.length === 0 ? agentErrorCodeSchema.safeParse(api.error) : undefined
  return { refusal: unread?.success === true ? unread.data : 'connection_model_required' }
}
