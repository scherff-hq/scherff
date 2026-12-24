import { CONNECTION_MODELS_MAX, readAnthropicModels, type ConnectionModel } from '@scherff/protocol'
import { AgentFailure } from '../util/failure'

const DEFAULT_BASE = 'https://api.anthropic.com'
const API_VERSION = '2023-06-01'
const PAGE_LIMIT = '100'
const DEFAULT_TIMEOUT_MS = 15_000

export interface AnthropicDeps {
  fetch: typeof fetch
  baseUrl?: string
  timeoutMs?: number
}

interface Page {
  data: ConnectionModel[]
  hasMore: boolean
  lastId: string | undefined
}

function pageOf(body: unknown): Page {
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const lastId = typeof record.last_id === 'string' ? record.last_id : undefined
  return { data: readAnthropicModels(record.data), hasMore: record.has_more === true, lastId }
}

async function fetchPage(key: string, deps: AnthropicDeps, afterId: string | undefined): Promise<Page> {
  const url = `${deps.baseUrl ?? DEFAULT_BASE}/v1/models?limit=${PAGE_LIMIT}${afterId === undefined ? '' : `&after_id=${encodeURIComponent(afterId)}`}`
  let response: Response
  try {
    response = await deps.fetch(url, {
      headers: { 'x-api-key': key, 'anthropic-version': API_VERSION },
      signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
  } catch {
    throw new AgentFailure('connection_unreachable')
  }
  if (response.status === 401 || response.status === 403) throw new AgentFailure('connection_key_rejected')
  if (!response.ok) throw new AgentFailure('connection_unreachable', { status: response.status })
  try {
    return pageOf(await response.json())
  } catch {
    throw new AgentFailure('connection_unreachable')
  }
}

export async function listAnthropicModels(key: string, deps: AnthropicDeps): Promise<ConnectionModel[]> {
  const models: ConnectionModel[] = []
  let afterId: string | undefined
  while (models.length < CONNECTION_MODELS_MAX) {
    const page = await fetchPage(key, deps, afterId)
    models.push(...page.data.slice(0, CONNECTION_MODELS_MAX - models.length))
    if (!page.hasMore || page.lastId === undefined || page.lastId === afterId) break
    afterId = page.lastId
  }
  if (models.length === 0) throw new AgentFailure('connection_no_models')
  return models
}
