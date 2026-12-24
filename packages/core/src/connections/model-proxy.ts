import { randomBytes } from 'node:crypto'
import { MODEL_BODY_MAX_BYTES, MODEL_STREAMS_PER_MACHINE, realClock } from '@scherff/protocol'
import type { Clock } from '@scherff/protocol'
import type { SettingsRepo } from '../store/settings'
import type { ToolkitTokenRepo } from '../store/toolkit-tokens'
import { hashToken } from '../wire/machine-registry'
import { Streams, guarded, readBody, readCapped } from '../toolkit/relay-support'
import type { HttpServer } from '../toolkit/relay-support'
import type { ToolkitSecrets } from '../toolkit/secrets'
import { KEY_HEADER, loadConnections } from './connection-store'
import type { StoredConnection } from './connection-store'
import { TextOnlyModels, imageRefusal, withoutImages } from './images'
import { keepAlive } from './keepalive'
import { ANTHROPIC_BASE, authorizeBearer, routeOf, tokenFieldOf, translates } from './kinds'
import type { KindRoute } from './kinds'
import { TranslateError, estimateTokens, toChatRequest } from './translate/request'
import { ERROR_BODY_MAX_BYTES, isTooLong, maskKey, toErrorBody, toMessage } from './translate/response'
import type { AnswerOptions, ErrorAnswer } from './translate/response'
import { SignatureStore, isRecord } from './translate/signatures'
import type { Signatures } from './translate/signatures'
import { toMessageStream } from './translate/stream'

const KEEPALIVE_AFTER_MS = 20_000
const KEEPALIVE_EVERY_MS = 15_000
const FORWARDED = new Set(['content-type', 'accept', 'user-agent'])
const FORWARDED_PREFIXES = ['anthropic-', 'x-stainless-']
const NOT_FORWARDED_BACK = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-encoding',
  'set-cookie',
  'set-cookie2',
])
const MIN_REDIRECT = 300
const MAX_REDIRECT = 399
const MIN_FAILED = 400
const NOT_FOUND = new Set([404, 405])
const BAD_GATEWAY = 502
const COUNT_PATH = 'v1/messages/count_tokens'
const MESSAGES_PATH = 'v1/messages'
const ID_BYTES = 12
const HUB_CALLER = '@hub'
const HUB_URL = 'http://hub.invalid/'
const ANTHROPIC_VERSION = '2023-06-01'
const INCOMPLETE = 'the hub could not complete the request'
const REDIRECTED = 'the model service answered with a redirect'
const TOO_MUCH = 'the model service sent more data than can be held'

export interface ModelProxyDeps {
  settings: SettingsRepo
  tokens: ToolkitTokenRepo
  secrets: ToolkitSecrets
  log(line: string): void
  fetch?: typeof fetch
  upstream?: string
  clock?: Clock
  now?: () => number
}

export type ModelProxy = (request: Request, id: string, path: string, server: HttpServer) => Promise<Response>

function failure(status: number, type: string, message: string): Response {
  return Response.json({ type: 'error', error: { type, message } }, { status })
}

function copiedHeaders(request: Request, prefixes: string[]): Headers {
  const headers = new Headers()
  for (const [name, value] of request.headers) {
    if (FORWARDED.has(name) || prefixes.some((prefix) => name.startsWith(prefix))) headers.set(name, value)
  }
  headers.set('accept-encoding', 'identity')
  return headers
}

function upstreamHeaders(request: Request, route: KindRoute, key: string | undefined): Headers {
  const headers = copiedHeaders(request, FORWARDED_PREFIXES)
  route.authorize(headers, key)
  return headers
}

function chatHeaders(request: Request, key: string | undefined): Headers {
  const headers = copiedHeaders(request, [])
  headers.set('content-type', 'application/json')
  authorizeBearer(headers, key)
  return headers
}

function responseHeaders(upstream: Response): Headers {
  const headers = new Headers()
  for (const [name, value] of upstream.headers) if (!NOT_FORWARDED_BACK.has(name)) headers.set(name, value)
  return headers
}

interface Call {
  request: Request
  id: string
  path: string
  machineId: string
  server: HttpServer
  list: StoredConnection[] | undefined
  connection: StoredConnection | undefined
  finish: (status: number) => void
}

interface Target {
  connection: StoredConnection
  base: string
  headers: Headers
  key: string | undefined
}

interface Outgoing {
  url: string
  headers: Headers
  body?: Uint8Array<ArrayBuffer> | undefined
  unseen?(): Uint8Array<ArrayBuffer> | undefined
  settle(upstream: Response): Promise<Response>
}

function forwardedSearch(connection: StoredConnection, request: Request): string {
  const url = new URL(request.url)
  if (connection.kind !== 'gemini') return url.search
  url.searchParams.delete('key')
  return url.search
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

async function cappedText(response: Response, max: number): Promise<string | undefined> {
  const bytes = await readCapped(response, max)
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes)
}

function estimate(body: unknown): Response {
  return Response.json({ input_tokens: estimateTokens(body) })
}

function isRedirect(upstream: Response): boolean {
  return upstream.status >= MIN_REDIRECT && upstream.status <= MAX_REDIRECT
}

async function refuseRedirect(upstream: Response): Promise<Response | undefined> {
  if (!isRedirect(upstream)) return undefined
  await upstream.body?.cancel()
  return failure(BAD_GATEWAY, 'api_error', REDIRECTED)
}

function relayed(upstream: Response, body: BodyInit | null = upstream.body): Response {
  return new Response(body, { status: upstream.status, headers: responseHeaders(upstream) })
}

function reshaped(upstream: Response, { status, body }: ErrorAnswer): Response {
  const headers = responseHeaders(upstream)
  headers.delete('content-type')
  return Response.json(body, { status, headers })
}

async function passOn(upstream: Response, target: Target, path: string, request: unknown): Promise<Response> {
  const refused = await refuseRedirect(upstream)
  if (refused !== undefined) return refused
  if (target.connection.kind === 'anthropic' || upstream.ok) return relayed(upstream)
  if (path === COUNT_PATH && NOT_FOUND.has(upstream.status)) {
    await upstream.body?.cancel()
    return estimate(request)
  }
  const text = await cappedText(upstream, ERROR_BODY_MAX_BYTES)
  if (text === undefined) return reshaped(upstream, toErrorBody(upstream.status, ''))
  if (isTooLong(upstream.status, text)) return reshaped(upstream, toErrorBody(upstream.status, text, target.key))
  return relayed(upstream, maskKey(text, target.key))
}

async function translateBack(upstream: Response, options: AnswerOptions, stream: boolean): Promise<Response> {
  const refused = await refuseRedirect(upstream)
  if (refused !== undefined) return refused
  const headers = responseHeaders(upstream)
  headers.delete('content-type')
  if (!upstream.ok) {
    const { status, body } = toErrorBody(upstream.status, (await cappedText(upstream, ERROR_BODY_MAX_BYTES)) ?? '', options.key)
    return Response.json(body, { status, headers })
  }
  if (stream && upstream.body !== null) {
    headers.set('content-type', 'text/event-stream')
    headers.set('cache-control', 'no-cache')
    return new Response(toMessageStream(upstream.body, options), { headers })
  }
  const text = await cappedText(upstream, MODEL_BODY_MAX_BYTES)
  if (text === undefined) return failure(BAD_GATEWAY, 'api_error', TOO_MUCH)
  try {
    return Response.json(toMessage(parseJson(text), options), { headers })
  } catch (e) {
    if (!(e instanceof TranslateError)) throw e
    return failure(BAD_GATEWAY, 'api_error', e.message)
  }
}

function prefixed(store: SignatureStore, prefix: string): Signatures {
  return {
    get: (id) => store.get(`${prefix}:${id}`),
    set: (id, signature) => {
      store.set(`${prefix}:${id}`, signature)
    },
  }
}

class Relay {
  private readonly streams = new Streams(MODEL_STREAMS_PER_MACHINE)
  private readonly signatures = new SignatureStore()
  private readonly textOnly = new TextOnlyModels()
  private readonly send: typeof fetch
  private readonly anthropicBase: string
  private readonly clock: Clock

  constructor(private readonly deps: ModelProxyDeps) {
    this.send = deps.fetch ?? fetch
    this.anthropicBase = (deps.upstream ?? ANTHROPIC_BASE).replace(/\/$/, '')
    this.clock = deps.clock ?? realClock
  }

  async run(call: Call): Promise<Response> {
    const { request, id, path, machineId, list, connection } = call
    if (list === undefined) return failure(503, 'api_error', 'the hub cannot read its connection list')
    if (connection === undefined || connection.off.includes(machineId) || !routeOf(connection.kind).allows(request.method, path))
      return failure(404, 'not_found_error', 'not found')
    const key = (await this.deps.secrets.get(id)).headers[KEY_HEADER]
    const route = routeOf(connection.kind)
    let target: Target
    try {
      const base = connection.kind === 'anthropic' ? this.anthropicBase : route.base(connection).replace(/\/$/, '')
      target = { connection, base, headers: upstreamHeaders(request, route, key), key }
    } catch {
      return failure(503, 'api_error', 'the key or address is not set on the hub')
    }
    const release = this.streams.take(machineId)
    if (release === undefined) return failure(429, 'rate_limit_error', 'too many open streams')
    try {
      return await this.forward(call, target, release)
    } catch {
      release()
      return failure(503, 'api_error', INCOMPLETE)
    }
  }

  private async forward(call: Call, target: Target, release: () => void): Promise<Response> {
    const { request } = call
    const refuse = (status: number, type: string, message: string): Response => {
      release()
      return failure(status, type, message)
    }
    const body = request.method === 'POST' ? await readBody(request, MODEL_BODY_MAX_BYTES).catch(() => undefined) : undefined
    if (request.method === 'POST' && body === undefined) return refuse(413, 'request_too_large', 'request too large')
    call.server.timeout(request, 0)
    const parsed = body === undefined ? undefined : parseJson(new TextDecoder().decode(body))
    let outgoing: Outgoing | Response
    try {
      outgoing = this.prepare(call, target, body, parsed, release)
    } catch (e) {
      if (!(e instanceof TranslateError)) throw e
      return refuse(400, 'invalid_request_error', e.message)
    }
    if (outgoing instanceof Response) {
      release()
      call.finish(outgoing.status)
      return outgoing
    }
    let answer: Response
    try {
      answer = await this.exchange(request, target.connection, outgoing, isRecord(parsed) && parsed.stream === true)
    } catch {
      return refuse(503, 'api_error', 'the model service could not be reached')
    }
    if (answer.body === null) {
      release()
      return answer
    }
    const stream = guarded(answer.body, () => {
      release()
      call.finish(answer.status)
    })
    return new Response(stream, { status: answer.status, headers: answer.headers })
  }

  private prepare(call: Call, target: Target, body: Uint8Array<ArrayBuffer> | undefined, parsed: unknown, release: () => void): Outgoing | Response {
    const { connection } = target
    const stripped = connection.kind === 'anthropic' ? undefined : withoutImages(parsed)
    if (stripped === undefined) return this.outgoing(call, target, body, parsed, release)
    const model = String(stripped.model)
    const unseeing = (): Outgoing | Response => this.outgoing(call, target, new TextEncoder().encode(JSON.stringify(stripped)), stripped, release)
    if (this.textOnly.has(connection.id, model)) return unseeing()
    const outgoing = this.outgoing(call, target, body, parsed, release)
    if (outgoing instanceof Response) return outgoing
    const unseen = (): Uint8Array<ArrayBuffer> | undefined => {
      this.textOnly.add(connection.id, model)
      const next = unseeing()
      return next instanceof Response ? undefined : next.body
    }
    return { ...outgoing, unseen }
  }

  private outgoing(call: Call, target: Target, body: Uint8Array<ArrayBuffer> | undefined, parsed: unknown, release: () => void): Outgoing | Response {
    const { request, path } = call
    const { connection, base, headers, key } = target
    const route = routeOf(connection.kind)
    if (!translates(connection) || (path !== MESSAGES_PATH && path !== COUNT_PATH)) {
      return {
        url: `${base}/${route.upstreamPath(path)}${forwardedSearch(connection, request)}`,
        headers,
        body,
        settle: (upstream) => {
          if (connection.kind === 'anthropic' && isRedirect(upstream)) release()
          return passOn(upstream, target, path, parsed)
        },
      }
    }
    if (!isRecord(parsed)) throw new TranslateError('the request is not a Messages request')
    if (path === COUNT_PATH) return estimate(parsed)
    const signatures = connection.kind === 'gemini' ? prefixed(this.signatures, connection.id) : undefined
    const stored = signatures === undefined ? {} : { signatures }
    const chat = toChatRequest(parsed, { ...stored, tokenField: tokenFieldOf(base) })
    const options: AnswerOptions = { ...stored, model: String(parsed.model), key, newId: () => randomBytes(ID_BYTES).toString('hex') }
    return {
      url: route.chatUrl(base),
      headers: chatHeaders(request, key),
      body: new TextEncoder().encode(JSON.stringify(chat)),
      settle: (upstream) => translateBack(upstream, options, parsed.stream === true),
    }
  }

  private exchange(request: Request, connection: StoredConnection, outgoing: Outgoing, stream: boolean): Promise<Response> {
    const patient = routeOf(connection.kind).keepalive && stream
    const own = new AbortController()
    const signal = patient ? AbortSignal.any([request.signal, own.signal]) : request.signal
    const send = (body: Uint8Array<ArrayBuffer> | undefined): Promise<Response> =>
      this.send(outgoing.url, {
        method: request.method,
        headers: outgoing.headers,
        ...(body === undefined ? {} : { body }),
        signal,
        redirect: 'manual',
      })
    const start = async (): Promise<Response> => {
      const first = await send(outgoing.body)
      if (outgoing.unseen === undefined) return outgoing.settle(first)
      const { refused, upstream } = await imageRefusal(first)
      return outgoing.settle(refused ? await send(outgoing.unseen()) : upstream)
    }
    if (!patient) return start()
    return keepAlive(start, {
      afterMs: KEEPALIVE_AFTER_MS,
      everyMs: KEEPALIVE_EVERY_MS,
      clock: this.clock,
      abort: () => {
        own.abort()
      },
    })
  }
}

export interface ModelRelay {
  proxy: ModelProxy
  ask: (connectionId: string, body: unknown, signal: AbortSignal) => Promise<Response>
}

type Answer = (response: Response) => Response

function tracked(deps: ModelProxyDeps, method: string, id: string, path: string, caller: () => string): { finish: Call['finish']; answer: Answer } {
  const now = deps.now ?? Date.now
  const started = now()
  let logged = false
  const finish = (status: number): void => {
    if (logged) return
    logged = true
    deps.log(`model ${method} ${id} ${path} ${caller()} ${String(status)} ${String(now() - started)}ms`)
  }
  const answer: Answer = (response) => {
    if (response.body === null || response.status >= MIN_FAILED) finish(response.status)
    return response
  }
  return { finish, answer }
}

function proxyOf(deps: ModelProxyDeps, relay: Relay): ModelProxy {
  return async (request, id, path, server) => {
    let machineId = '-'
    const { finish, answer } = tracked(deps, request.method, id, path, () => machineId)
    try {
      const list = await loadConnections(deps.settings)
      const connection = list?.find((c) => c.id === id)
      const credential = routeOf(connection?.kind ?? 'anthropic').credential(request)
      const owner = credential === undefined ? undefined : await deps.tokens.machineOf(hashToken(credential))
      if (owner === undefined) return answer(failure(401, 'authentication_error', 'unauthorized'))
      machineId = owner
      return answer(await relay.run({ request, id, path, machineId, server, list, connection, finish }))
    } catch {
      return answer(failure(503, 'api_error', INCOMPLETE))
    }
  }
}

function askOf(deps: ModelProxyDeps, relay: Relay): ModelRelay['ask'] {
  return async (id, body, signal) => {
    const headers = { 'content-type': 'application/json', 'anthropic-version': ANTHROPIC_VERSION }
    const request = new Request(`${HUB_URL}${MESSAGES_PATH}`, { method: 'POST', headers, body: JSON.stringify(body), signal })
    const { finish, answer } = tracked(deps, request.method, id, MESSAGES_PATH, () => HUB_CALLER)
    try {
      const list = await loadConnections(deps.settings)
      const connection = list?.find((c) => c.id === id)
      const server: HttpServer = { timeout: () => undefined }
      return answer(await relay.run({ request, id, path: MESSAGES_PATH, machineId: HUB_CALLER, server, list, connection, finish }))
    } catch {
      return answer(failure(503, 'api_error', INCOMPLETE))
    }
  }
}

export function createModelRelay(deps: ModelProxyDeps): ModelRelay {
  const relay = new Relay(deps)
  return { proxy: proxyOf(deps, relay), ask: askOf(deps, relay) }
}

export function createModelProxy(deps: ModelProxyDeps): ModelProxy {
  return createModelRelay(deps).proxy
}
