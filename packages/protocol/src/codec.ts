import { agentErrorSchema } from './errors'
import { agentToHubSchema, hubToAgentSchema, type AgentToHub, type HubToAgent } from './messages'

export const UNKNOWN_COMMAND = agentErrorSchema.parse({ code: 'unknown_command' })

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

export function decodeAgentToHub(raw: string): AgentToHub | null {
  const parsed = agentToHubSchema.safeParse(parseJson(raw))
  return parsed.success ? parsed.data : null
}

export function decodeHubToAgent(raw: string): HubToAgent | null {
  const parsed = hubToAgentSchema.safeParse(parseJson(raw))
  return parsed.success ? (parsed.data as HubToAgent) : null
}

export function decode(raw: string): AgentToHub | HubToAgent | null {
  return decodeAgentToHub(raw) ?? decodeHubToAgent(raw)
}

export function readHelloProtocol(raw: string): number | null {
  const data = parseJson(raw) as { type?: unknown; protocol?: unknown } | null | undefined
  if (data?.type !== 'hello') return null
  return typeof data.protocol === 'number' && Number.isInteger(data.protocol) ? data.protocol : null
}

export function unknownCommandResult(raw: string): AgentToHub | null {
  const data = parseJson(raw) as { type?: unknown; requestId?: unknown } | null | undefined
  if (data?.type !== 'command') return null
  if (typeof data.requestId !== 'string' || data.requestId === '') return null
  return { type: 'result', requestId: data.requestId, ok: false, error: UNKNOWN_COMMAND }
}
