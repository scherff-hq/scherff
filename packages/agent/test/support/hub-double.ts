import type { Server, ServerWebSocket } from 'bun'
import type { AgentToHub, HubToAgent } from '@scherff/protocol'

export interface HubConnection {
  received: AgentToHub[]
  open: boolean
  authorization: string | null
  send(msg: HubToAgent | object): void
  close(code?: number, reason?: string): void
  of<T extends AgentToHub['type']>(type: T): Extract<AgentToHub, { type: T }>[]
}

export interface HubDoubleOptions {
  port?: number
  token?: string
  answerPings?: boolean
  answerTickets?: boolean
}

export interface HubDouble {
  port: number
  url: string
  upgrades: number
  rejected: number
  connections: HubConnection[]
  stop(): void
}

interface Data {
  conn: HubConnection
}

export function startHubDouble(options: HubDoubleOptions = {}): HubDouble {
  const token = options.token ?? 'secret'
  const answerPings = options.answerPings ?? true
  const answerTickets = options.answerTickets ?? true
  const sockets = new Map<HubConnection, ServerWebSocket<Data>>()
  const double: HubDouble = { port: 0, url: '', upgrades: 0, rejected: 0, connections: [], stop: () => undefined }
  const server: Server<Data> = Bun.serve<Data>({
    port: options.port ?? 0,
    hostname: '127.0.0.1',
    fetch(req, srv) {
      const authorization = req.headers.get('authorization')
      if (authorization !== `Bearer ${token}`) {
        double.rejected += 1
        return new Response('unauthorized', { status: 401 })
      }
      double.upgrades += 1
      const conn: HubConnection = {
        received: [],
        open: false,
        authorization,
        send: (msg) => {
          sockets.get(conn)?.send(JSON.stringify(msg))
        },
        close: (code, reason) => {
          sockets.get(conn)?.close(code, reason)
        },
        of: (type) => conn.received.filter((m): m is Extract<AgentToHub, { type: typeof type }> => m.type === type),
      }
      if (srv.upgrade(req, { data: { conn } })) return undefined
      return new Response('upgrade failed', { status: 400 })
    },
    websocket: {
      open: (ws) => {
        ws.data.conn.open = true
        sockets.set(ws.data.conn, ws)
        double.connections.push(ws.data.conn)
      },
      message: (ws, raw) => {
        const msg = JSON.parse(String(raw)) as AgentToHub
        if (msg.type === 'ping') {
          if (answerPings) ws.send(JSON.stringify({ type: 'pong', id: msg.id }))
          return
        }
        ws.data.conn.received.push(msg)
        if (msg.type === 'jobTicketRequest' && msg.op.kind === 'list' && answerTickets)
          ws.send(JSON.stringify({ type: 'jobTicketReply', requestId: msg.requestId, ok: true, data: { kind: 'list', jobs: [] } }))
      },
      close: (ws) => {
        ws.data.conn.open = false
        sockets.delete(ws.data.conn)
      },
    },
  })
  double.port = server.port ?? 0
  double.url = `ws://127.0.0.1:${String(double.port)}/agent`
  double.stop = () => {
    void server.stop(true)
  }
  return double
}

export async function startHubDoubleOnPort(port: number, options: HubDoubleOptions = {}): Promise<HubDouble> {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      return startHubDouble({ ...options, port })
    } catch (e) {
      if ((e as { code?: unknown }).code !== 'EADDRINUSE') throw e
      await Bun.sleep(50)
    }
  }
  throw new Error(`port ${String(port)} stayed in use`)
}
