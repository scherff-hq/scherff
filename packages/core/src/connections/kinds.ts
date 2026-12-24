import { readOpenAiModels } from '@scherff/protocol'
import type { ConnectionKind } from '@scherff/protocol'
import { readCapped } from '../toolkit/relay-support'
import { KEY_HEADER } from './connection-store'
import type { StoredConnection, Wire } from './connection-store'
import { isRecord } from './translate/signatures'

export const ANTHROPIC_BASE = 'https://api.anthropic.com'
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com'
const OPENAI_HOST = 'api.openai.com'
const GEMINI_KEY_HEADER = 'x-goog-api-key'
const CHECK_TIMEOUT_MS = 15_000
const MIN_OK = 200
const MAX_OK = 299
const REJECTED = new Set([401, 403])
const BAD_REQUEST = 400
const KEY_WORDS = /api key/i
const BEARER = /^Bearer\s+(\S+)\s*$/i
const OPENAI_PREFIX = /^v1\//
const NOT_SPOKEN = new Set([404, 405, 501])
const UNAVAILABLE = new Set([429, 502, 503, 504])
const PROBE_BODY_MAX_BYTES = 64 * 1024
const LIST_BODY_MAX_BYTES = 8 * 1024 * 1024
const MIN_REDIRECT = 300
const MAX_REDIRECT = 399

export interface KindRoute {
  base(c: StoredConnection): string
  upstreamPath(path: string): string
  allows(method: string, path: string): boolean
  credential(request: Request): string | undefined
  authorize(headers: Headers, key: string | undefined): void
  chatUrl(base: string): string
  keepalive: boolean
}

export type ProbeResult = 'ok' | 'connection_key_rejected' | 'connection_unreachable' | 'connection_no_models' | 'connection_context_required'

export type WireResult = Wire | 'connection_format_unsupported' | 'connection_key_rejected' | 'connection_unreachable'

function requireKey(key: string | undefined): string {
  if (key === undefined) throw new Error('the key is not set')
  return key
}

function bearerOf(request: Request): string | undefined {
  return request.headers.get('authorization')?.match(BEARER)?.[1]
}

function headerOf(request: Request, name: string): string | undefined {
  const value = request.headers.get(name)
  return value === null || value === '' ? undefined : value
}

export function authorizeBearer(headers: Headers, key: string | undefined): void {
  if (key !== undefined) headers.set('authorization', `Bearer ${key}`)
}

export function translates(connection: StoredConnection): boolean {
  return connection.kind === 'gemini' || (connection.kind === 'openai' && connection.wire !== 'messages')
}

export function checkable(connection: Pick<StoredConnection, 'kind'>): boolean {
  return connection.kind !== 'anthropic'
}

export function tokenFieldOf(base: string): 'max_tokens' | 'max_completion_tokens' {
  return new URL(base).hostname === OPENAI_HOST ? 'max_completion_tokens' : 'max_tokens'
}

const MESSAGES_ALLOWED = ['POST v1/messages', 'POST v1/messages/count_tokens']
const ANTHROPIC_ALLOWED = new Set([...MESSAGES_ALLOWED, 'GET v1/models'])
const GEMINI_ALLOWED = new Set([...MESSAGES_ALLOWED, 'GET v1beta/models'])

function anthropicCredential(request: Request): string | undefined {
  return headerOf(request, KEY_HEADER) ?? bearerOf(request)
}

const anthropic: KindRoute = {
  base: () => ANTHROPIC_BASE,
  upstreamPath: (path) => path,
  allows: (method, path) => ANTHROPIC_ALLOWED.has(`${method} ${path}`),
  credential: anthropicCredential,
  authorize: (headers, key) => {
    headers.set(KEY_HEADER, requireKey(key))
  },
  chatUrl: (base) => `${base}/chat/completions`,
  keepalive: false,
}

const gemini: KindRoute = {
  base: () => GEMINI_BASE,
  upstreamPath: (path) => path,
  allows: (method, path) => GEMINI_ALLOWED.has(`${method} ${path}`),
  credential: (request) => anthropicCredential(request) ?? headerOf(request, GEMINI_KEY_HEADER),
  authorize: (headers, key) => {
    headers.set(GEMINI_KEY_HEADER, requireKey(key))
  },
  chatUrl: (base) => `${base}/v1beta/openai/chat/completions`,
  keepalive: true,
}

const openai: KindRoute = {
  base: (c) => {
    if (c.baseUrl === undefined) throw new Error('the address is not set')
    return c.baseUrl
  },
  upstreamPath: (path) => path.replace(OPENAI_PREFIX, ''),
  allows: (method, path) => ANTHROPIC_ALLOWED.has(`${method} ${path}`),
  credential: anthropicCredential,
  authorize: authorizeBearer,
  chatUrl: (base) => `${base}/chat/completions`,
  keepalive: true,
}

const ROUTES: Record<ConnectionKind, KindRoute> = { anthropic, gemini, openai }

export function routeOf(kind: ConnectionKind): KindRoute {
  return ROUTES[kind]
}

export function modelListHeaders(kind: ConnectionKind, key: string | undefined): Headers {
  const headers = new Headers()
  if (kind === 'anthropic') headers.set('anthropic-version', '2023-06-01')
  routeOf(kind).authorize(headers, key)
  return headers
}

function probeRequest(kind: ConnectionKind, baseUrl: string, key: string | undefined): { url: string; headers: Headers } {
  const headers = modelListHeaders(kind, key)
  if (kind === 'anthropic') return { url: `${baseUrl}/v1/models?limit=1`, headers }
  if (kind === 'gemini') return { url: `${baseUrl}/v1beta/models?pageSize=1`, headers }
  return { url: `${baseUrl}/models`, headers }
}

async function listed(response: Response, needsContext: boolean): Promise<ProbeResult> {
  const bytes = await readCapped(response, LIST_BODY_MAX_BYTES)
  if (bytes === undefined) return 'connection_unreachable'
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isRecord(body)) return 'ok'
    const list = 'data' in body ? body.data : body.models
    if (Array.isArray(list) && list.length === 0) return 'connection_no_models'
    if (needsContext && readOpenAiModels(body).some((model) => model.context === undefined)) return 'connection_context_required'
    return 'ok'
  } catch {
    return 'ok'
  }
}

async function geminiKeyInvalid(response: Response): Promise<boolean> {
  try {
    const body: unknown = await response.json()
    const error = isRecord(body) ? body.error : undefined
    if (!isRecord(error)) return false
    const details = Array.isArray(error.details) ? (error.details as unknown[]) : []
    if (details.some((d) => isRecord(d) && d.reason === 'API_KEY_INVALID')) return true
    return error.status === 'INVALID_ARGUMENT' && typeof error.message === 'string' && KEY_WORDS.test(error.message)
  } catch {
    return false
  }
}

export async function keyRejected(kind: ConnectionKind, response: Response): Promise<boolean> {
  if (kind === 'gemini' && response.status === BAD_REQUEST && (await geminiKeyInvalid(response))) return true
  await response.body?.cancel().catch(() => undefined)
  return REJECTED.has(response.status)
}

export async function probe(kind: ConnectionKind, baseUrl: string, key: string | undefined, send: typeof fetch, needsContext = false): Promise<ProbeResult> {
  try {
    const { url, headers } = probeRequest(kind, baseUrl, key)
    const response = await send(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    if (response.status >= MIN_OK && response.status <= MAX_OK) return await listed(response, needsContext)
    return (await keyRejected(kind, response)) ? 'connection_key_rejected' : 'connection_unreachable'
  } catch {
    return 'connection_unreachable'
  }
}

type Answered = 'spoken' | 'absent' | 'denied' | 'unreachable'

async function jsonObject(response: Response): Promise<Record<string, unknown> | undefined> {
  const bytes = await readCapped(response, PROBE_BODY_MAX_BYTES)
  if (bytes === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function answersIn(wire: Wire, body: Record<string, unknown>): boolean {
  if (wire === 'messages') return body.type === 'message' || body.type === 'error'
  return Array.isArray(body.choices) || isRecord(body.error)
}

async function judge(wire: Wire, response: Response): Promise<Answered> {
  const { status } = response
  const redirected = status >= MIN_REDIRECT && status <= MAX_REDIRECT
  if (redirected || UNAVAILABLE.has(status) || REJECTED.has(status) || NOT_SPOKEN.has(status)) {
    await response.body?.cancel()
    if (REJECTED.has(status)) return 'denied'
    return NOT_SPOKEN.has(status) ? 'absent' : 'unreachable'
  }
  const body = await jsonObject(response)
  if (body === undefined) return 'absent'
  if (response.ok) return answersIn(wire, body) ? 'spoken' : 'absent'
  return typeof body.error === 'string' ? 'absent' : 'spoken'
}

async function ask(wire: Wire, url: string, key: string | undefined, send: typeof fetch): Promise<Answered> {
  const headers = new Headers({ 'content-type': 'application/json' })
  authorizeBearer(headers, key)
  try {
    const response = await send(url, { method: 'POST', headers, body: '{}', redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    return await judge(wire, response)
  } catch {
    return 'unreachable'
  }
}

export async function probeWire(baseUrl: string, key: string | undefined, send: typeof fetch): Promise<WireResult> {
  const messages = await ask('messages', `${baseUrl}/messages`, key, send)
  if (messages === 'spoken') return 'messages'
  if (messages === 'unreachable') return 'connection_unreachable'
  const chat = await ask('chat', `${baseUrl}/chat/completions`, key, send)
  if (chat === 'spoken') return 'chat'
  if (chat === 'unreachable') return 'connection_unreachable'
  return chat === 'denied' || messages === 'denied' ? 'connection_key_rejected' : 'connection_format_unsupported'
}
