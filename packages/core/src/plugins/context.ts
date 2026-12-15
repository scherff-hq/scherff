import type { AdapterContext, HubPluginContext } from '@scherff/sdk'
import type { Clock } from '../util/clock'
import { createAgentLink } from './agent-link'
import { HubPluginHandle } from './handle'
import type { PluginServices } from './services'

export type { PluginDashboard, PluginHooksStore, PluginServices } from './services'

export interface ScopedPluginContext {
  ctx: HubPluginContext
  release(): void
}

export function createPluginContext(base: AdapterContext, id: string, services: PluginServices, clock: Clock, log: (e: unknown) => void): ScopedPluginContext {
  const handle = new HubPluginHandle({ id, services, clock, log, agent: createAgentLink(services.links, id, log) })
  return {
    ctx: { ...base, plugin: handle },
    release() {
      handle.release()
    },
  }
}
