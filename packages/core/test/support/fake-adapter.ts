import type { Adapter, AdapterContext, CoreEvent } from '@scherff/sdk'

export interface FakeAdapterOptions {
  since?: number
  failStart?: boolean
  hangStart?: boolean
  hangStop?: boolean
  failEvents?: boolean
  hangEvents?: boolean
  subscribeOnStart?: boolean
}

export class FakeAdapter implements Adapter {
  readonly events: CoreEvent[] = []
  ctx: AdapterContext | undefined
  stopped = false
  private unsubscribe: (() => void) | undefined

  constructor(
    readonly id: string,
    private options: FakeAdapterOptions = {},
  ) {}

  async start(ctx: AdapterContext): Promise<void> {
    this.ctx = ctx
    if (this.options.subscribeOnStart !== false) this.listen(this.options.since ?? 0)
    if (this.options.failStart === true) throw new Error('start failed')
    if (this.options.hangStart === true) await new Promise<void>(() => undefined)
  }

  listen(since: number): void {
    const ctx = this.ctx
    if (ctx === undefined) throw new Error('adapter not started')
    this.unsubscribe = ctx.subscribe(since, async (event) => {
      this.events.push(event)
      if (this.options.failEvents === true) throw new Error('handler failed')
      if (this.options.hangEvents === true) await new Promise<void>(() => undefined)
    })
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.unsubscribe?.()
    if (this.options.hangStop === true) await new Promise<void>(() => undefined)
  }
}
