import type { Server, ServerWebSocket } from 'bun'
import {
  BACKPRESSURE_LIMIT_BYTES,
  CLOSE_CODES,
  HELLO_TIMEOUT_MS,
  IDLE_TIMEOUT_MS,
  MAX_FRAME_BYTES,
  checkProtocol,
  decodeAgentToHub,
  readHelloProtocol,
} from '@scherff/protocol'
import type { Hello } from '@scherff/protocol'
import type { ModelProxy } from '../connections/model-proxy'
import type { McpProxy } from '../toolkit/mcp-proxy'
import { ServerConn } from './server-conn'
import type { AuthenticatedMachine, ServerConnection } from './server-conn'

export interface WsServerOptions {
  port: number
  hostname?: string
  path?: string
  authenticate(token: string): Promise<AuthenticatedMachine | undefined>
  onConnection(conn: ServerConnection): void
  http?: (request: Request, rest: string, machine: AuthenticatedMachine) => Promise<Response>
  mcp?: McpProxy
  model?: ModelProxy
  job?: (request: Request, id: string) => Promise<Response>
  helloTimeoutMs?: number
  idleTimeoutMs?: number
  onError?(e: unknown): void
  log?(line: string): void
}

interface ConnData {
  machine: AuthenticatedMachine
  token: string
  rejected?: boolean
  conn?: ServerConn
  helloTimer?: ReturnType<typeof setTimeout>
}

export function bearerToken(req: Request): string | undefined {
  const header = req.headers.get('authorization')
  return header?.match(/^Bearer\s+(\S+)\s*$/i)?.[1]
}

const MCP_ROUTE = '/mcp/'
const MODEL_ROUTE = '/model/'
const JOB_ROUTE = '/job/'
const OAUTH_DISCOVERY = '/.well-known/oauth-'

type HelloCheck = { kind: 'rejected'; code: number; reason: string } | { kind: 'accepted'; hello: Hello }

function singleSegment(pathname: string, prefix: string): string | undefined {
  const id = pathname.slice(prefix.length).replace(/\/$/, '')
  return id === '' || id.includes('/') ? undefined : id
}

function reject(ws: ServerWebSocket<ConnData>, code: number, reason: string): void {
  ws.data.rejected = true
  ws.close(code, reason)
}

export class WsServer {
  private server: Server<ConnData> | undefined
  private readonly live = new Map<string, ServerConn>()

  constructor(private readonly opts: WsServerOptions) {}

  get address(): { hostname: string; port: number } {
    if (!this.server?.port) throw new Error('server not started')
    return { hostname: this.opts.hostname ?? '127.0.0.1', port: this.server.port }
  }

  connection(machineId: string): ServerConnection | undefined {
    return this.live.get(machineId)
  }

  start(): number {
    const path = this.opts.path ?? '/agent'
    const hostname = this.opts.hostname ?? '127.0.0.1'
    const helloMs = this.opts.helloTimeoutMs ?? HELLO_TIMEOUT_MS
    const idleMs = this.opts.idleTimeoutMs ?? IDLE_TIMEOUT_MS
    const server = Bun.serve<ConnData>({
      port: this.opts.port,
      hostname,
      fetch: async (req, srv) => {
        const pathname = new URL(req.url).pathname
        if (pathname.startsWith(`${path}/`) && pathname.includes(OAUTH_DISCOVERY)) return new Response('not found', { status: 404 })
        const proxied = this.proxied(req, srv, path, pathname)
        if (proxied !== undefined) return proxied
        const http = this.opts.http
        const nested = http !== undefined && pathname.startsWith(`${path}/`)
        if (pathname !== path && !nested) return new Response('not found', { status: 404 })
        const token = bearerToken(req)
        const machine = token === undefined ? undefined : await this.opts.authenticate(token)
        if (!machine || token === undefined) return new Response('unauthorized', { status: 401 })
        if (nested) return http(req, pathname.slice(path.length), machine)
        if (srv.upgrade(req, { data: { machine, token } })) return undefined
        return new Response('upgrade required', { status: 426 })
      },
      websocket: {
        maxPayloadLength: MAX_FRAME_BYTES,
        backpressureLimit: BACKPRESSURE_LIMIT_BYTES,
        closeOnBackpressureLimit: true,
        open: (ws) => {
          ws.data.helloTimer = setTimeout(() => {
            reject(ws, CLOSE_CODES.helloTimeout, 'hello timeout')
          }, helloMs)
        },
        message: async (ws, raw) => {
          if (ws.data.rejected) return
          const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
          const conn = ws.data.conn
          if (conn) {
            await this.frame(ws, conn, text)
            return
          }
          clearTimeout(ws.data.helloTimer)
          this.hello(ws, text, idleMs)
        },
        close: (ws, code, reason) => {
          clearTimeout(ws.data.helloTimer)
          ws.data.conn?.closed({ code, reason })
        },
      },
    })
    this.server = server
    const port = server.port ?? 0
    this.opts.log?.(`listening on ${hostname}:${String(port)}`)
    return port
  }

  stop(): void {
    for (const c of [...this.live.values()]) c.close(CLOSE_CODES.normal, 'shutdown')
    void this.server?.stop(true)
    this.server = undefined
  }

  private proxied(req: Request, srv: Server<ConnData>, path: string, pathname: string): Promise<Response> | Response | undefined {
    const { mcp, model, job } = this.opts
    if (mcp !== undefined && pathname.startsWith(`${path}${MCP_ROUTE}`)) {
      const id = singleSegment(pathname, `${path}${MCP_ROUTE}`)
      return id === undefined ? new Response('not found', { status: 404 }) : mcp(req, id, srv)
    }
    if (job !== undefined && pathname.startsWith(`${path}${JOB_ROUTE}`)) {
      const id = singleSegment(pathname, `${path}${JOB_ROUTE}`)
      return id === undefined ? new Response('not found', { status: 404 }) : job(req, id)
    }
    if (model !== undefined && pathname.startsWith(`${path}${MODEL_ROUTE}`)) {
      const rest = pathname.slice(path.length + MODEL_ROUTE.length)
      const slash = rest.indexOf('/')
      const id = slash < 0 ? '' : rest.slice(0, slash)
      const upstreamPath = slash < 0 ? '' : rest.slice(slash + 1)
      return id === '' || upstreamPath === '' ? new Response('not found', { status: 404 }) : model(req, id, upstreamPath, srv)
    }
    return undefined
  }

  private async frame(ws: ServerWebSocket<ConnData>, conn: ServerConn, text: string): Promise<void> {
    const msg = decodeAgentToHub(text)
    if (!msg) {
      this.opts.onError?.(new Error(`invalid message from ${conn.machine.id}`))
      return
    }
    if (msg.type === 'ping' && (await this.opts.authenticate(ws.data.token))?.id !== conn.machine.id) {
      ws.data.rejected = true
      conn.close(CLOSE_CODES.revoked, 'revoked')
      return
    }
    conn.receive(msg)
  }

  private hello(ws: ServerWebSocket<ConnData>, text: string, idleMs: number): void {
    const failure = this.helloFailure(text, ws.data.machine.id)
    if (failure.kind === 'rejected') {
      reject(ws, failure.code, failure.reason)
      return
    }
    const hello = failure.hello
    const next = new ServerConn(ws, ws.data.machine, hello, idleMs, (e) => {
      this.opts.onError?.(e)
    })
    this.live.get(hello.machineId)?.close(CLOSE_CODES.replaced, 'replaced')
    ws.data.conn = next
    this.live.set(hello.machineId, next)
    this.opts.log?.(`machine ${hello.machineId} connected`)
    next.onClose(({ code, reason }) => {
      if (this.live.get(hello.machineId) === next) this.live.delete(hello.machineId)
      this.opts.log?.(`machine ${hello.machineId} disconnected (code ${String(code)}, reason "${reason}")`)
    })
    try {
      this.opts.onConnection(next)
    } catch (e) {
      this.opts.onError?.(e)
    }
  }

  private helloFailure(text: string, machineId: string): HelloCheck {
    const protocol = readHelloProtocol(text)
    if (protocol === null) return { kind: 'rejected', code: CLOSE_CODES.badHello, reason: 'expected hello' }
    const check = checkProtocol(protocol)
    if (!check.ok) return { kind: 'rejected', code: CLOSE_CODES.protocolMismatch, reason: check.reason }
    const hello = decodeAgentToHub(text)
    if (hello?.type !== 'hello') return { kind: 'rejected', code: CLOSE_CODES.badHello, reason: 'expected hello' }
    if (hello.machineId !== machineId) return { kind: 'rejected', code: CLOSE_CODES.machineMismatch, reason: 'machine mismatch' }
    return { kind: 'accepted', hello }
  }
}
