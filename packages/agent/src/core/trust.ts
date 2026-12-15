import { isAbsolute } from 'node:path'
import type { CoreContext } from './context'

export class TrustRequests {
  private pending = new Map<string, (trust: boolean | undefined) => void>()

  constructor(private readonly ctx: CoreContext) {}

  request(cwd: string, signal: AbortSignal): Promise<boolean | undefined> {
    if (!isAbsolute(cwd) || signal.aborted) return Promise.resolve(undefined)
    const requestId = this.ctx.newId()
    const reply = new Promise<boolean | undefined>((resolve) => this.pending.set(requestId, resolve))
    signal.addEventListener(
      'abort',
      () => {
        if (!this.pending.has(requestId)) return
        this.settle(requestId, undefined)
        this.ctx.send({ type: 'trustCancel', requestId })
      },
      { once: true },
    )
    if (!this.ctx.send({ type: 'trustRequest', requestId, cwd })) this.settle(requestId, undefined)
    return reply
  }

  settle(requestId: string, trust: boolean | undefined): void {
    const resolve = this.pending.get(requestId)
    if (!resolve) return
    this.pending.delete(requestId)
    resolve(trust)
  }

  release(): void {
    for (const id of [...this.pending.keys()]) this.settle(id, undefined)
  }
}
