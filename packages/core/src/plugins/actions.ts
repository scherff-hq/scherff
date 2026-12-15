import type { IntentResult, PluginActionHandler } from '@scherff/sdk'
import { refuse } from '../input/common'
import type { ActionHandlers } from '../input/common'
import { guarded } from './guard'

export interface PluginActions {
  handlers: ActionHandlers
  register(plugin: string, handlers: Record<string, PluginActionHandler>): () => void
}

export function createPluginActions(log: (scope: string) => (e: unknown) => void): PluginActions {
  const registered = new Map<string, Map<string, PluginActionHandler>>()
  return {
    handlers: {
      'plugin.action': async (action): Promise<IntentResult> => {
        const handler = registered.get(action.plugin)?.get(action.kind)
        if (handler === undefined) return refuse('not_supported')
        return guarded<IntentResult>(log(`plugin:${action.plugin}`), async () => {
          const result = await handler(action.payload)
          return result
        })
      },
    },
    register(plugin, handlers) {
      const own = new Map(Object.entries(handlers))
      registered.set(plugin, own)
      return () => {
        if (registered.get(plugin) === own) registered.delete(plugin)
      }
    },
  }
}
