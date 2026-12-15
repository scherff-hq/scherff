import { memoryTransportPair, serveCommands } from '@scherff/protocol'
import type { AgentSide, AgentToHub, CommandHandlers, Hello } from '@scherff/protocol'
import { createLinks } from '../../src/index'
import type { Links, ServerConnection } from '../../src/index'
import { hello as makeHello } from './ws'

export interface Agent {
  conn: ServerConnection
  side: AgentSide
  received: unknown[]
  send(msg: AgentToHub): void
}

export function agentFor(machineId: string, helloOverrides: Partial<Hello> = {}, handlers?: CommandHandlers): Agent {
  const pair = memoryTransportPair()
  const hello = makeHello(machineId, helloOverrides)
  const conn: ServerConnection = Object.assign(pair.hub, { machine: { id: machineId, name: hello.name }, hello })
  const received: unknown[] = []
  pair.agent.onMessage((m) => received.push(m))
  if (handlers) serveCommands(pair.agent, handlers)
  return { conn, side: pair.agent, received, send: (msg) => pair.agent.send(msg) }
}

export function newLinks(options: { rpcTimeoutMs?: number } = {}): { links: Links; logged: unknown[] } {
  const logged: unknown[] = []
  const links = createLinks({
    log: () => (e) => {
      logged.push(e)
    },
    ...options,
  })
  return { links, logged }
}
