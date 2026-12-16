import { TOOLKIT_BODY_MAX_BYTES, TOOLKIT_STREAMS_PER_MACHINE } from '@scherff/protocol'
import type { ToolkitRemote } from '@scherff/protocol'
import type { SettingsRepo } from '../store/settings'
import type { ToolkitTokenRepo } from '../store/toolkit-tokens'
import { bearerToken } from '../wire/ws-server'
import { hashToken } from '../wire/machine-registry'
import type { EntrySecrets, ToolkitSecrets } from './secrets'
import { loadToolkit, upstreamAllowed } from './toolkit-store'

const FORWARDED = ['content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
const SESSION_HEADER = 'mcp-session-id'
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
  'www-authenticate',
])
const METHODS = new Set(['POST', 'GET', 'DELETE'])
const SESSIONS_MAX = 10_000
const JSON_RPC_ERROR = -32000
const MIN_REDIRECT = 300
const MAX_REDIRECT = 399
const UNAUTHORIZED = 401
const MIN_FAILED = 400

export interface McpProxyDeps {
  settings: SettingsRepo
  tokens: ToolkitTokenRepo
  secrets: ToolkitSecrets
  log(line: string): void
  allowLoopbackHttp?: boolean
  fetch?: typeof fetch
  now?: () => number
}

export interface HttpServer {
  timeout(request: Request, seconds: number): void
}

export type McpProxy = (request: Request, id: string, server: HttpServer) => Promise<Response>

function rpcError(status: number, message: string): Response {
  return Response.json({ jsonrpc: '2.0', error: { code: JSON_RPC_ERROR, message }, id: null }, { status })
}

async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (request.body === null) return new Uint8Array()
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > TOOLKIT_BODY_MAX_BYTES) return undefined
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = request.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > TOOLKIT_BODY_MAX_BYTES) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
  const body = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.byteLength
  }
  return body
}

function upstreamHeaders(request: Request, secrets: Record<string, string>): Headers {
  const headers = new Headers()
  for (const name of FORWARDED) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  headers.set('accept-encoding', 'identity')
  for (const [name, value] of Object.entries(secrets)) headers.set(name, value)
  return headers
}

function responseHeaders(upstream: Response): Headers {
  const headers = new Headers()
  for (const [name, value] of upstream.headers) if (!NOT_FORWARDED_BACK.has(name)) headers.set(name, value)
  return headers
}

class Sessions {
  private readonly bound = new Map<string, string>()

  owner(session: string): string | undefined {
    return this.bound.get(session)
  }

  bind(session: string, owner: string): void {
    if (!this.bound.has(session) && this.bound.size >= SESSIONS_MAX) {
      const oldest = this.bound.keys().next()
      if (!oldest.done) this.bound.delete(oldest.value)
    }
    this.bound.set(session, owner)
  }

  unbind(session: string): void {
    this.bound.delete(session)
  }
}

class Streams {
  private readonly open = new Map<string, number>()

  take(machineId: string): (() => void) | undefined {
    const now = this.open.get(machineId) ?? 0
    if (now >= TOOLKIT_STREAMS_PER_MACHINE) return undefined
    this.open.set(machineId, now + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const left = (this.open.get(machineId) ?? 1) - 1
      if (left <= 0) this.open.delete(machineId)
      else this.open.set(machineId, left)
    }
  }
}

function guarded(body: ReadableStream<Uint8Array>, release: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          release()
          controller.close()
        } else controller.enqueue(value)
      } catch (e) {
        release()
        controller.error(e)
      }
    },
    cancel(reason) {
      release()
      return reader.cancel(reason)
    },
  })
}

interface Call {
  request: Request
  entry: ToolkitRemote
  machineId: string
  server: HttpServer
  finish: (status: number) => void
}

class Relay {
  private readonly sessions = new Sessions()
  private readonly streams = new Streams()
  private readonly send: typeof fetch

  constructor(private readonly deps: McpProxyDeps) {
    this.send = deps.fetch ?? fetch
  }

  async run(call: Call): Promise<Response> {
    const { request, entry, machineId } = call
    const owner = `${machineId}/${entry.id}`
    const session = request.headers.get(SESSION_HEADER)
    const stored = await this.deps.secrets.get(entry.id)
    const early = this.early(call, owner, session, stored)
    if (early !== undefined) return early
    const release = this.streams.take(machineId)
    if (release === undefined) return rpcError(503, 'too many open streams')
    const body = request.method === 'POST' ? await readBody(request).catch(() => undefined) : undefined
    if (request.method === 'POST' && body === undefined) {
      release()
      return rpcError(413, 'request too large')
    }
    call.server.timeout(request, 0)
    const upstream = await this.forward(call, entry.auth === 'header' ? stored.headers : {}, body)
    if (upstream === undefined) {
      release()
      return rpcError(503, 'the server could not be reached')
    }
    const refused = refusal(upstream)
    if (refused !== undefined) {
      release()
      await upstream.body?.cancel()
      return refused
    }
    this.remember(call, owner, session, upstream)
    return this.reply(call, upstream, release)
  }

  private early(call: Call, owner: string, session: string | null, stored: EntrySecrets): Response | undefined {
    const { entry } = call
    if (entry.auth === 'oauth') return rpcError(503, 'sign-in to this server is not available yet')
    if (!upstreamAllowed(entry.upstreamUrl, this.deps.allowLoopbackHttp ?? false)) return rpcError(503, 'the server address is not allowed')
    const bound = session === null ? undefined : this.sessions.owner(session)
    if (bound !== undefined && bound !== owner) return rpcError(404, 'session not found')
    if (entry.auth === 'header' && entry.headerNames.some((name) => stored.headers[name] === undefined))
      return rpcError(503, 'credentials are not set on the hub')
    return undefined
  }

  private async forward(call: Call, secrets: Record<string, string>, body: Uint8Array<ArrayBuffer> | undefined): Promise<Response | undefined> {
    const { request, entry } = call
    try {
      return await this.send(entry.upstreamUrl, {
        method: request.method,
        headers: upstreamHeaders(request, secrets),
        ...(body === undefined ? {} : { body }),
        signal: request.signal,
        redirect: 'manual',
      })
    } catch {
      return undefined
    }
  }

  private remember(call: Call, owner: string, session: string | null, upstream: Response): void {
    if (upstream.status >= MIN_FAILED) return
    const issued = upstream.headers.get(SESSION_HEADER)
    if (issued !== null) this.sessions.bind(issued, owner)
    if (session === null) return
    if (call.request.method === 'DELETE') this.sessions.unbind(session)
    else this.sessions.bind(session, owner)
  }

  private reply(call: Call, upstream: Response, release: () => void): Response {
    const headers = responseHeaders(upstream)
    if (upstream.body === null) {
      release()
      call.finish(upstream.status)
      return new Response(null, { status: upstream.status, headers })
    }
    const body = guarded(upstream.body, () => {
      release()
      call.finish(upstream.status)
    })
    return new Response(body, { status: upstream.status, headers })
  }
}

function refusal(upstream: Response): Response | undefined {
  if (upstream.status >= MIN_REDIRECT && upstream.status <= MAX_REDIRECT) return rpcError(502, 'the server answered with a redirect')
  if (upstream.status === UNAUTHORIZED) return rpcError(502, 'the server refused the stored credentials')
  return undefined
}

export function createMcpProxy(deps: McpProxyDeps): McpProxy {
  const now = deps.now ?? Date.now
  const relay = new Relay(deps)
  return async (request, id, server) => {
    const started = now()
    let machineId = '-'
    let logged = false
    const finish = (status: number): void => {
      if (logged) return
      logged = true
      deps.log(`mcp ${request.method} ${id} ${machineId} ${String(status)} ${String(now() - started)}ms`)
    }
    const answer = (response: Response): Response => {
      if (response.body === null || response.status >= MIN_FAILED) finish(response.status)
      return response
    }
    try {
      const token = bearerToken(request)
      const owner = token === undefined ? undefined : await deps.tokens.machineOf(hashToken(token))
      if (owner === undefined) return answer(rpcError(UNAUTHORIZED, 'unauthorized'))
      machineId = owner
      if (!METHODS.has(request.method)) return answer(new Response(null, { status: 405, headers: { allow: [...METHODS].join(', ') } }))
      const entry = (await loadToolkit(deps.settings)).find((e) => e.id === id)
      if (entry?.kind !== 'remote') return answer(rpcError(404, 'unknown server'))
      return answer(await relay.run({ request, entry, machineId, server, finish }))
    } catch {
      return answer(rpcError(503, 'the hub could not complete the request'))
    }
  }
}
