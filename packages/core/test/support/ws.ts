import { PROTOCOL_VERSION } from '@scherff/protocol'
import type { AgentToHub, Hello, ProviderInfo } from '@scherff/protocol'
import { createMachineRegistry, WsServer } from '../../src/index'
import type { MachineRegistry, ServerConnection, WsServerOptions } from '../../src/index'
import type { StoreEnv } from './stores'

export interface RawSocket {
  ws: WebSocket
  open: boolean
  close: { code: number; reason: string } | undefined
  messages: string[]
}

export function rawSocket(url: string, token?: string): RawSocket {
  const state: RawSocket = { ws: undefined as unknown as WebSocket, open: false, close: undefined, messages: [] }
  const options = token === undefined ? {} : { headers: { Authorization: `Bearer ${token}` } }
  const ws = new WebSocket(url, options as unknown as string[])
  state.ws = ws
  ws.onopen = () => {
    state.open = true
  }
  ws.onmessage = (e) => {
    state.messages.push(String(e.data))
  }
  ws.onclose = (e) => {
    state.close = { code: e.code, reason: e.reason }
  }
  return state
}

export const CLAUDE_PROVIDER: ProviderInfo = {
  id: 'claude',
  label: 'Claude',
  capabilities: {
    accounts: true,
    usage: true,
    context: true,
    handoff: true,
    rollover: true,
    compact: true,
    terminal: true,
    resume: true,
    pastSessions: true,
    subagents: true,
    login: false,
  },
}

export function hello(machineId: string, overrides: Partial<Hello> = {}): Hello {
  return {
    type: 'hello',
    protocol: PROTOCOL_VERSION,
    machineId,
    name: machineId,
    version: '0.1.0',
    sessions: [],
    providers: [CLAUDE_PROVIDER],
    accounts: [],
    favorites: [],
    ...overrides,
  }
}

export interface Hub {
  registry: MachineRegistry
  server: WsServer
  url: string
  base: string
  conns: ServerConnection[]
  received: { machine: string; msg: AgentToHub }[]
  errors: unknown[]
  logged: string[]
  sockets: RawSocket[]
  socket(token?: string): RawSocket
  authCalls: string[]
}

async function startHub(env: StoreEnv, options: Partial<WsServerOptions> = {}): Promise<{ hub: Hub; stop: () => Promise<void> }> {
  const store = await env.open()
  const registry = createMachineRegistry({ store, clock: env.clock })
  const conns: ServerConnection[] = []
  const received: Hub['received'] = []
  const errors: unknown[] = []
  const logged: string[] = []
  const authCalls: string[] = []
  const sockets: RawSocket[] = []
  const server = new WsServer({
    port: 0,
    authenticate: (token) => {
      authCalls.push(token)
      return registry.verify(token)
    },
    onConnection: (conn) => {
      conns.push(conn)
      conn.onMessage((msg) => received.push({ machine: conn.machine.id, msg }))
    },
    onError: (e) => errors.push(e),
    log: (line) => logged.push(line),
    ...options,
  })
  const port = server.start()
  const hub: Hub = {
    registry,
    server,
    url: `ws://127.0.0.1:${String(port)}/agent`,
    base: `http://127.0.0.1:${String(port)}`,
    conns,
    received,
    errors,
    logged,
    sockets,
    authCalls,
    socket: (token) => {
      const s = rawSocket(`ws://127.0.0.1:${String(port)}/agent`, token)
      sockets.push(s)
      return s
    },
  }
  return {
    hub,
    stop: async () => {
      for (const s of sockets) s.ws.close()
      server.stop()
      await store.close()
    },
  }
}

export async function withHub(env: StoreEnv, options: Partial<WsServerOptions>, fn: (hub: Hub) => Promise<void>): Promise<void> {
  const { hub, stop } = await startHub(env, options)
  try {
    await fn(hub)
  } finally {
    await stop()
  }
}
