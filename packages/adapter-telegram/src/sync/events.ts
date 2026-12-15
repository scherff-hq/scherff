import type { AdapterContext, CoreEvent } from '@scherff/sdk'
import { loadCursor, saveCursor } from './cursor'

export interface EventHandlers {
  event(event: CoreEvent): Promise<void>
  resync(): Promise<void>
}

export interface EventLoop {
  stop(): Promise<void>
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function handle(ctx: AdapterContext, handlers: EventHandlers, event: CoreEvent): Promise<void> {
  try {
    if (event.type === 'resync') await handlers.resync()
    else await handlers.event(event)
  } catch (error) {
    ctx.log({ level: 'error', message: 'telegram event failed', data: { type: event.type, seq: event.seq, error: message(error) } })
  }
  try {
    await saveCursor(ctx, event.seq)
  } catch (error) {
    ctx.log({ level: 'error', message: 'telegram cursor not saved', data: { seq: event.seq, error: message(error) } })
  }
}

export function startEventLoop(ctx: AdapterContext, handlers: EventHandlers): EventLoop {
  let chain: Promise<void> = Promise.resolve()
  let unsubscribe: (() => void) | undefined
  let stopped = false
  const ready = loadCursor(ctx)
    .then((since) => {
      if (stopped) return
      unsubscribe = ctx.subscribe(since, (event) => {
        if (event.type.startsWith('term.')) return
        chain = chain.then(() => handle(ctx, handlers, event))
      })
    })
    .catch((error: unknown) => {
      ctx.log({ level: 'error', message: 'telegram event stream not started', data: { error: message(error) } })
    })
  return {
    async stop() {
      stopped = true
      await ready
      unsubscribe?.()
      await chain
    },
  }
}
