import type { CoreEvent } from '@scherff/sdk'
import type { EventHandlers } from './events'

export function composeHandlers(...all: EventHandlers[]): EventHandlers {
  async function runAll(call: (handlers: EventHandlers) => Promise<void>): Promise<void> {
    const failures: Error[] = []
    for (const handlers of all) {
      try {
        await call(handlers)
      } catch (error) {
        failures.push(error instanceof Error ? error : new Error('telegram handler failed', { cause: error }))
      }
    }
    const [first] = failures
    if (first !== undefined) throw first
  }
  return {
    event: (event: CoreEvent) => runAll((handlers) => handlers.event(event)),
    resync: () => runAll((handlers) => handlers.resync()),
  }
}
