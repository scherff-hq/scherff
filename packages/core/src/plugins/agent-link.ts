import type { Links } from '../links/links'

export type AgentHandler = (machineId: string, payload: unknown) => unknown

export interface AgentLink {
  onAgent(kind: string, handler: AgentHandler): void
  sendAgent(machineId: string, kind: string, payload: unknown): boolean
  release(): void
}

export function createAgentLink(links: Links, plugin: string, log: (e: unknown) => void): AgentLink {
  const handlers = new Map<string, AgentHandler>()
  const stop = links.onPlugin(plugin, (machineId, kind, payload) => {
    const handler = handlers.get(kind)
    if (handler === undefined) {
      log(new Error(`plugin ${plugin} got an unknown message kind from ${machineId}`))
      return
    }
    try {
      const result = handler(machineId, payload)
      if (result instanceof Promise) result.catch(log)
    } catch (e) {
      log(e)
    }
  })
  return {
    onAgent(kind, handler) {
      handlers.set(kind, handler)
    },
    sendAgent: (machineId, kind, payload) => links.sendPlugin(machineId, plugin, kind, payload),
    release() {
      stop()
      handlers.clear()
    },
  }
}
