import { AgentFailure } from '../util/failure'

const DEFAULT_TIMEOUT_MS = 15_000

export interface ListerDeps {
  fetch: typeof fetch
  baseUrl: string
  timeoutMs?: number
}

const KEY_WORDS = /api[ _-]?key/i

async function keyInvalid(response: Response): Promise<boolean> {
  try {
    const error = recordOf(recordOf(await response.json()).error)
    const details = Array.isArray(error.details) ? (error.details as unknown[]) : []
    if (details.some((d) => recordOf(d).reason === 'API_KEY_INVALID')) return true
    return error.status === 'INVALID_ARGUMENT' && typeof error.message === 'string' && KEY_WORDS.test(error.message)
  } catch {
    return false
  }
}

export async function getJson(url: string, headers: Record<string, string>, deps: ListerDeps): Promise<unknown> {
  let response: Response
  try {
    response = await deps.fetch(url, { headers, signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS) })
  } catch {
    throw new AgentFailure('connection_unreachable')
  }
  if (response.status === 401 || response.status === 403) throw new AgentFailure('connection_key_rejected')
  if (response.status === 400 && (await keyInvalid(response))) throw new AgentFailure('connection_key_rejected')
  if (!response.ok) throw new AgentFailure('connection_unreachable', { status: response.status })
  try {
    return await response.json()
  } catch {
    throw new AgentFailure('connection_unreachable')
  }
}

export const recordOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})

export const positiveInt = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)
