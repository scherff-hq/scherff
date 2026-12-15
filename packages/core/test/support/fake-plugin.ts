import type { HubPlugin, HubPluginContext, PluginHandle } from '@scherff/sdk'

export interface FakePluginOptions {
  failStart?: boolean
  hangStart?: boolean
}

export class FakePlugin implements HubPlugin {
  ctx: HubPluginContext | undefined
  stopped = false

  constructor(
    readonly id: string,
    private options: FakePluginOptions = {},
  ) {}

  get handle(): PluginHandle {
    if (this.ctx === undefined) throw new Error('plugin not started')
    return this.ctx.plugin
  }

  async start(ctx: HubPluginContext): Promise<void> {
    this.ctx = ctx
    if (this.options.failStart === true) throw new Error('start failed')
    if (this.options.hangStart === true) await new Promise<void>(() => undefined)
  }

  stop(): Promise<void> {
    this.stopped = true
    return Promise.resolve()
  }
}
