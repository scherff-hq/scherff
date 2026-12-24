import { CONNECTION_MODELS_MAX, readAnthropicModels, readGeminiModels, readOpenAiModels } from '@scherff/protocol'
import type { ConnectionModel } from '@scherff/protocol'
import type { StoredConnection } from '../connections/connection-store'
import { ANTHROPIC_BASE, keyRejected, modelListHeaders, routeOf } from '../connections/kinds'
import { isRecord } from '../connections/translate/signatures'
import { readCapped } from '../toolkit/relay-support'

const LIST_BODY_MAX_BYTES = 8 * 1024 * 1024
const TIMEOUT_MS = 15_000
const PAGES_MAX = 20

export type Listed = { models: ConnectionModel[] } | { error: 'connection_key_rejected' | 'connection_unreachable' | 'connection_no_models' }

interface Page {
  models: ConnectionModel[]
  next: string | undefined
}

export interface ListOptions {
  key: string | undefined
  send: typeof fetch
  signal: AbortSignal
  upstream?: string | undefined
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

const after = (param: string, value: string | undefined): string => (value === undefined ? '' : `${param}=${encodeURIComponent(value)}`)

function withLimits(row: unknown): ConnectionModel[] {
  const fields = isRecord(row) ? row : {}
  const limit = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)
  const context = limit(fields.max_input_tokens)
  const output = limit(fields.max_tokens)
  return readAnthropicModels([row]).map((model) => ({
    ...model,
    ...(context === undefined ? {} : { context }),
    ...(output === undefined ? {} : { output }),
  }))
}

interface Source {
  url(base: string, cursor: string | undefined): string
  read(body: Record<string, unknown>, connection: StoredConnection): Page
}

const cursorOf = (body: Record<string, unknown>): string | undefined => (body.has_more === true ? text(body.last_id) : undefined)

const SOURCES: Record<StoredConnection['kind'], Source> = {
  anthropic: {
    url: (base, cursor) => `${base}/v1/models?limit=100&${after('after_id', cursor)}`,
    read: (body) => ({ models: (Array.isArray(body.data) ? (body.data as unknown[]) : []).flatMap(withLimits), next: cursorOf(body) }),
  },
  gemini: {
    url: (base, cursor) => `${base}/v1beta/models?pageSize=1000&${after('pageToken', cursor)}`,
    read: (body) => ({ models: readGeminiModels(body), next: text(body.nextPageToken) }),
  },
  openai: {
    url: (base, cursor) => `${base}/models${cursor === undefined ? '' : `?${after('after', cursor)}`}`,
    read: (body, connection) => ({ models: readOpenAiModels(body, connection.context), next: cursorOf(body) }),
  },
}

function baseOf(connection: StoredConnection, upstream: string | undefined): string {
  const base = connection.kind === 'anthropic' ? (upstream ?? ANTHROPIC_BASE) : routeOf(connection.kind).base(connection)
  return base.replace(/\/$/, '')
}

async function page(connection: StoredConnection, cursor: string | undefined, options: ListOptions): Promise<Page | Listed> {
  const source = SOURCES[connection.kind]
  const url = source.url(baseOf(connection, options.upstream), cursor).replace(/&$/, '')
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(TIMEOUT_MS)])
  const headers = modelListHeaders(connection.kind, options.key)
  const response = await options.send(url, { method: 'GET', headers, redirect: 'manual', signal })
  if (!response.ok) {
    const rejected = await keyRejected(connection.kind, response)
    return { error: rejected ? 'connection_key_rejected' : 'connection_unreachable' }
  }
  const bytes = await readCapped(response, LIST_BODY_MAX_BYTES)
  const body: unknown = JSON.parse(new TextDecoder().decode(bytes))
  return source.read(isRecord(body) ? body : {}, connection)
}

export async function listModels(connection: StoredConnection, options: ListOptions): Promise<Listed> {
  const models: ConnectionModel[] = []
  try {
    let cursor: string | undefined
    for (let count = 0; count < PAGES_MAX && models.length < CONNECTION_MODELS_MAX; count += 1) {
      const found = await page(connection, cursor, options)
      if ('error' in found) return found
      if (!('next' in found)) break
      models.push(...found.models.slice(0, CONNECTION_MODELS_MAX - models.length))
      if (found.next === undefined || found.next === cursor) break
      cursor = found.next
    }
  } catch {
    return { error: 'connection_unreachable' }
  }
  return models.length === 0 ? { error: 'connection_no_models' } : { models }
}
