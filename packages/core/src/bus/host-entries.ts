import type { Adapter, HubPlugin } from '@scherff/sdk'
import { createPluginContext } from '../plugins/context'
import type { PluginServices } from '../plugins/services'
import { createAdapterContext } from './adapter-context'
import type { ScopedContext } from './adapter-context'
import type { AdapterHostOptions } from './adapter-host'

export interface Running {
  what: string
  start(): Promise<void>
  stop(): Promise<void>
  release(): void
}

export interface HostEntries {
  adapter(adapter: Adapter): Running
  plugin(plugin: HubPlugin, services: PluginServices): Running
}

export function createHostEntries(options: AdapterHostOptions): HostEntries {
  const contextFor = (id: string, scope: string): ScopedContext =>
    createAdapterContext({
      adapter: { id },
      store: options.store,
      bus: options.bus,
      locale: options.locale,
      messageRetentionDays: options.messageRetentionDays,
      home: options.home,
      backend: options.backend,
      log: options.log(scope),
    })
  return {
    adapter(adapter) {
      const scoped = contextFor(adapter.id, `adapter:${adapter.id}`)
      return {
        what: `adapter ${adapter.id}`,
        start: () => adapter.start(scoped.ctx),
        stop: () => adapter.stop(),
        release: () => {
          scoped.release()
        },
      }
    },
    plugin(plugin, services) {
      const scoped = contextFor(plugin.id, `plugin:${plugin.id}`)
      const hosted = createPluginContext(scoped.ctx, plugin.id, services, options.clock, options.log(`plugin:${plugin.id}`))
      return {
        what: `plugin ${plugin.id}`,
        start: () => plugin.start(hosted.ctx),
        stop: () => plugin.stop(),
        release: () => {
          hosted.release()
          scoped.release()
        },
      }
    },
  }
}
