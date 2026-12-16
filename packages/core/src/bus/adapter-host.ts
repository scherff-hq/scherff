import { PLUGIN_NAME } from '@scherff/protocol'
import type { Adapter, HubPlugin, Locale } from '@scherff/sdk'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { AdapterBackend } from './adapter-context'
import type { PluginServices } from '../plugins/services'
import type { EventBus } from './event-bus'
import { createHostEntries } from './host-entries'
import type { Running } from './host-entries'

export interface AdapterHost {
  start(adapters: Adapter[], plugins?: HubPlugin[]): Promise<void>
  stop(): Promise<void>
}

export interface AdapterHostOptions {
  store: Store
  bus: EventBus
  clock: Clock
  locale: Locale
  messageRetentionDays: number | null
  home: string
  backend: AdapterBackend
  log: (scope: string) => (e: unknown) => void
  timeoutMs?: number
  plugins?: PluginServices
}

const DEFAULT_TIMEOUT_MS = 10_000

export function createAdapterHost(options: AdapterHostOptions): AdapterHost {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const hostLog = options.log('adapters')
  const running: Running[] = []

  const within = async (work: Promise<void>, what: string): Promise<void> => {
    let handle: unknown
    const timer = new Promise<never>((_, reject) => {
      handle = options.clock.setTimeout(() => {
        reject(new Error(`${what} timed out after ${String(timeoutMs)} ms`))
      }, timeoutMs)
    })
    try {
      await Promise.race([work, timer])
    } finally {
      options.clock.clearTimeout(handle)
    }
  }

  const entries = createHostEntries(options)

  const startOne = async (entry: Running): Promise<void> => {
    running.push(entry)
    try {
      await within(entry.start(), `${entry.what} start`)
    } catch (e) {
      entry.release()
      hostLog(e)
    }
  }

  const stopOne = async (entry: Running): Promise<void> => {
    entry.release()
    try {
      await within(entry.stop(), `${entry.what} stop`)
    } catch (e) {
      hostLog(e)
    }
  }

  const checkIds = (adapters: Adapter[], plugins: HubPlugin[]): void => {
    const ids = new Set<string>()
    for (const id of [...adapters.map((a) => a.id), ...plugins.map((p) => p.id)]) {
      if (ids.has(id)) throw new Error(`duplicate adapter or plugin id ${id}`)
      ids.add(id)
    }
    for (const plugin of plugins) {
      if (!PLUGIN_NAME.test(plugin.id)) throw new Error(`plugin id ${plugin.id} is not a valid plugin name`)
    }
  }

  return {
    async start(adapters, plugins = []) {
      checkIds(adapters, plugins)
      const services = options.plugins
      if (plugins.length > 0 && services === undefined) throw new Error('plugins are not available in this host')
      const started = [...adapters.map((a) => entries.adapter(a)), ...(services === undefined ? [] : plugins.map((p) => entries.plugin(p, services)))]
      await Promise.all(started.map(startOne))
    },
    async stop() {
      await Promise.all(running.splice(0).map(stopOne))
    },
  }
}
