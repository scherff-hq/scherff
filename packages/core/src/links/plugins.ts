import { PLUGIN_NAME, pluginMessageSchema } from '@scherff/protocol'
import type { HubToAgent } from '@scherff/protocol'

export type PluginHandler = (machineId: string, kind: string, payload: unknown) => void

export class PluginRouter {
  private readonly handlers = new Map<string, Set<PluginHandler>>()

  constructor(private readonly onError: (e: unknown) => void) {}

  on(name: string, fn: PluginHandler): () => void {
    if (!PLUGIN_NAME.test(name)) throw new Error(`invalid plugin name: ${name}`)
    const set = this.handlers.get(name) ?? new Set<PluginHandler>()
    set.add(fn)
    this.handlers.set(name, set)
    return () => {
      set.delete(fn)
    }
  }

  dispatch(machineId: string, plugin: string, kind: string, payload: unknown): void {
    for (const fn of [...(this.handlers.get(plugin) ?? [])]) {
      try {
        fn(machineId, kind, payload)
      } catch (e) {
        this.onError(e)
      }
    }
  }
}

export function pluginEnvelope(plugin: string, kind: string, payload: unknown): HubToAgent | undefined {
  const parsed = pluginMessageSchema.safeParse({ type: 'plugin', plugin, kind, payload })
  return parsed.success ? parsed.data : undefined
}
