import type { PluginRefusal } from '@scherff/sdk'
import { refuse } from '../input/common'

export async function guarded<T>(log: (e: unknown) => void, work: () => Promise<T | PluginRefusal>): Promise<T | PluginRefusal> {
  try {
    return await work()
  } catch (e) {
    log(e)
    return refuse('internal')
  }
}
