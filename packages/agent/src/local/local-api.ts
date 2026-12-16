import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  type AgentToBridge,
  type AlarmOp,
  type AlarmOutcome,
  type JobOp,
  type JobOutcome,
  type HookEvent,
  type PermissionRequest,
  type SessionInfo,
  type SyncApiReply,
  type SyncApiRequest,
} from '@scherff/protocol'
import type { SessionTable } from '../sessions/session-table'
import type { FileResult, HandoffResult } from './results'
import { BridgeSockets, type SocketData } from './bridge-sockets'
import { handleAlarm, handleHandoff, handleJob, handleHook, handleSendFile, handleSync, handleTrust } from './http-handlers'

export interface SessionListing {
  tag: string
  title: string
  cwd: string
  status: SessionInfo['status']
  connected: boolean
  pane?: string
  sessionId?: string
}

export interface HubState {
  connected: boolean
  lastError?: string
}

export interface LocalApiEvents {
  onHook(ev: HookEvent): Promise<object | undefined>
  onPermissionRequest(tag: string, req: PermissionRequest): void
  onBridgeChange(s: SessionInfo): void
  onSync(req: SyncApiRequest): Promise<SyncApiReply>
  onTrust?(cwd: string, signal: AbortSignal): Promise<boolean | undefined>
  onSendFile?(tag: string, path: string, caption?: string): Promise<FileResult>
  onHandoff?(tag: string, notePath: string): Promise<HandoffResult>
  onHandoffNote?(tag: string, note: string): Promise<HandoffResult>
  onAlarm?(tag: string, op: AlarmOp): Promise<AlarmOutcome>
  onJob?(tag: string, op: JobOp): Promise<JobOutcome>
  listSessions?(): SessionListing[]
  hubState?(): HubState
}

export interface LocalApiOptions {
  socketPath: string
  table: SessionTable
  events: LocalApiEvents
  hookToken: string
}

export interface LocalApi {
  stop(): void
  sendToBridge(tag: string, msg: AgentToBridge): boolean
}

export async function fetchHubState(socketPath: string, timeoutMs: number): Promise<HubState | undefined> {
  try {
    const r = await fetch('http://localhost/hub', { unix: socketPath, signal: AbortSignal.timeout(timeoutMs) })
    return r.ok ? ((await r.json()) as HubState) : undefined
  } catch {
    return undefined
  }
}

async function daemonAnswers(socketPath: string): Promise<boolean> {
  try {
    const r = await fetch('http://localhost/health', { unix: socketPath, signal: AbortSignal.timeout(1000) })
    return (await r.text()) === 'ok'
  } catch {
    return false
  }
}

function readRoute(pathname: string, events: LocalApiEvents): Response | undefined {
  if (pathname === '/health') return new Response('ok')
  if (pathname === '/hub') return Response.json(events.hubState?.() ?? { connected: false })
  if (pathname === '/sessions') return Response.json(events.listSessions?.() ?? [])
  return undefined
}

export async function startLocalApi(opts: LocalApiOptions): Promise<LocalApi> {
  const { table, events, socketPath, hookToken } = opts
  const bridges = new BridgeSockets(table, events)

  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 })
  chmodSync(dirname(socketPath), 0o700)
  if (await daemonAnswers(socketPath)) throw new Error('scherff agent already running')
  rmSync(socketPath, { force: true })

  const server = Bun.serve<SocketData>({
    unix: socketPath,
    fetch(req, srv) {
      const url = new URL(req.url)
      const read = req.method === 'GET' ? readRoute(url.pathname, events) : undefined
      if (read) return read
      if (url.pathname === '/bridge') {
        if (srv.upgrade(req, { data: {} })) return undefined
        return new Response('upgrade required', { status: 426 })
      }
      if (req.method !== 'POST') return new Response('not found', { status: 404 })
      if (url.pathname === '/hook') return longRequest(srv, req, () => handleHook(req, table, events, hookToken))
      if (url.pathname === '/trust') return longRequest(srv, req, () => handleTrust(req, events))
      if (url.pathname === '/sync') return longRequest(srv, req, () => handleSync(req, events))
      if (url.pathname === '/handoff') return longRequest(srv, req, () => handleHandoff(req, events))
      if (url.pathname === '/alarm') return longRequest(srv, req, () => handleAlarm(req, events))
      if (url.pathname === '/send_file') return longRequest(srv, req, () => handleSendFile(req, events))
      if (url.pathname === '/job') return longRequest(srv, req, () => handleJob(req, events))
      return new Response('not found', { status: 404 })
    },
    websocket: {
      message: (ws, raw) => {
        bridges.message(ws, raw)
      },
      close: (ws) => {
        bridges.close(ws)
      },
    },
  })

  chmodSync(socketPath, 0o600)

  return {
    stop() {
      void server.stop(true)
      rmSync(socketPath, { force: true })
    },
    sendToBridge: (tag, msg) => bridges.send(tag, msg),
  }
}

function longRequest(srv: Bun.Server<SocketData>, req: Request, run: () => Promise<Response>): Promise<Response> {
  srv.timeout(req, 0)
  return run()
}
