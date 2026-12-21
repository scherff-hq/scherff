import { MODEL_BODY_MAX_BYTES, MODEL_STREAMS_PER_MACHINE } from '@scherff/protocol'
import type { SettingsRepo } from '../store/settings'
import type { ToolkitTokenRepo } from '../store/toolkit-tokens'
import { hashToken } from '../wire/machine-registry'
import { Streams, guarded, readBody } from '../toolkit/relay-support'
import type { HttpServer } from '../toolkit/relay-support'
import type { ToolkitSecrets } from '../toolkit/secrets'
import { KEY_HEADER, loadConnections } from './connection-store'

const DEFAULT_UPSTREAM = 'https://api.anthropic.com'
const ALLOWED = new Set(['POST v1/messages', 'POST v1/messages/count_tokens', 'GET v1/models'])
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

export interface ModelProxyDeps {
  settings: SettingsRepo
  tokens: ToolkitTokenRepo
  secrets: ToolkitSecrets
  log(line: string): void
  fetch?: typeof fetch
  upstream?: string
  now?: () => number
}

export type ModelProxy = (request: Request, id: string, path: string, server: HttpServer) => Promise<Response>

function failure(status: number, type: string, message: string): Response {
  return Response.json({ type: 'error', error: { type, message } }, { status })
}

function credentialOf(request: Request): string | undefined {
  const key = request.headers.get(KEY_HEADER)
  if (key !== null && key !== '') return key
  return request.headers.get('authorization')?.match(/^Bearer\s+(\S+)\s*$/i)?.[1]
}

function upstreamHeaders(request: Request, key: string): Headers {
  const headers = new Headers()
  for (const [name, value] of request.headers) {
    if (FORWARDED.has(name) || FORWARDED_PREFIXES.some((prefix) => name.startsWith(prefix))) headers.set(name, value)
  }
  headers.set('accept-encoding', 'identity')
  headers.set(KEY_HEADER, key)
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
  finish: (status: number) => void
}

class Relay {
  private readonly streams = new Streams(MODEL_STREAMS_PER_MACHINE)
  private readonly send: typeof fetch
  private readonly base: string

  constructor(private readonly deps: ModelProxyDeps) {
    this.send = deps.fetch ?? fetch
    this.base = (deps.upstream ?? DEFAULT_UPSTREAM).replace(/\/$/, '')
  }

  async run(call: Call): Promise<Response> {
    const { request, id, path, machineId } = call
    const list = await loadConnections(this.deps.settings)
    if (list === undefined) return failure(503, 'api_error', 'the hub cannot read its connection list')
    const connection = list.find((c) => c.id === id)
    if (connection === undefined || connection.off.includes(machineId) || !ALLOWED.has(`${request.method} ${path}`))
      return failure(404, 'not_found_error', 'not found')
    const key = (await this.deps.secrets.get(id)).headers[KEY_HEADER]
    if (key === undefined) return failure(503, 'api_error', 'the key is not set on the hub')
    const release = this.streams.take(machineId)
    if (release === undefined) return failure(429, 'rate_limit_error', 'too many open streams')
    try {
      return await this.forward(call, key, release)
    } catch {
      release()
      return failure(503, 'api_error', 'the hub could not complete the request')
    }
  }

  private async forward(call: Call, key: string, release: () => void): Promise<Response> {
    const { request, path } = call
    const refuse = (status: number, type: string, message: string): Response => {
      release()
      return failure(status, type, message)
    }
    const body = request.method === 'POST' ? await readBody(request, MODEL_BODY_MAX_BYTES).catch(() => undefined) : undefined
    if (request.method === 'POST' && body === undefined) return refuse(413, 'request_too_large', 'request too large')
    call.server.timeout(request, 0)
    let upstream: Response
    try {
      upstream = await this.send(`${this.base}/${path}${new URL(request.url).search}`, {
        method: request.method,
        headers: upstreamHeaders(request, key),
        ...(body === undefined ? {} : { body }),
        signal: request.signal,
        redirect: 'manual',
      })
    } catch {
      return refuse(503, 'api_error', 'the model service could not be reached')
    }
    if (upstream.status >= MIN_REDIRECT && upstream.status <= MAX_REDIRECT) {
      await upstream.body?.cancel()
      return refuse(502, 'api_error', 'the model service answered with a redirect')
    }
    const headers = responseHeaders(upstream)
    if (upstream.body === null) {
      release()
      return new Response(null, { status: upstream.status, headers })
    }
    const stream = guarded(upstream.body, () => {
      release()
      call.finish(upstream.status)
    })
    return new Response(stream, { status: upstream.status, headers })
  }
}

export function createModelProxy(deps: ModelProxyDeps): ModelProxy {
  const now = deps.now ?? Date.now
  const relay = new Relay(deps)
  return async (request, id, path, server) => {
    const started = now()
    let machineId = '-'
    let logged = false
    const finish = (status: number): void => {
      if (logged) return
      logged = true
      deps.log(`model ${request.method} ${id} ${path} ${machineId} ${String(status)} ${String(now() - started)}ms`)
    }
    const answer = (response: Response): Response => {
      if (response.body === null || response.status >= MIN_FAILED) finish(response.status)
      return response
    }
    try {
      const credential = credentialOf(request)
      const owner = credential === undefined ? undefined : await deps.tokens.machineOf(hashToken(credential))
      if (owner === undefined) return answer(failure(401, 'authentication_error', 'unauthorized'))
      machineId = owner
      return answer(await relay.run({ request, id, path, machineId, server, finish }))
    } catch {
      return answer(failure(503, 'api_error', 'the hub could not complete the request'))
    }
  }
}
