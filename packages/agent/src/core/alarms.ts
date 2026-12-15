import type { AlarmOp, AlarmOutcome, AlarmReply, AlarmRequest } from '@scherff/protocol'
import type { CoreContext } from './context'

const HUB_OFFLINE: AlarmOutcome = { ok: false, error: { code: 'hub_offline' } }
const HUB_TIMEOUT: AlarmOutcome = { ok: false, error: { code: 'hub_timeout' } }

const CREATE_ATTEMPTS = 3

interface PendingAlarm {
  resolve(outcome: AlarmOutcome): void
  frame: AlarmRequest
  left: number
  timer: unknown
}

export class AlarmRequests {
  private readonly pending = new Map<string, PendingAlarm>()

  constructor(
    private readonly ctx: CoreContext,
    private readonly timeoutMs: number,
  ) {}

  request(tag: string, op: AlarmOp): Promise<AlarmOutcome> {
    const requestId = this.ctx.newId()
    return new Promise<AlarmOutcome>((resolve) => {
      const frame: AlarmRequest = { type: 'alarmRequest', requestId, tag, op }
      this.pending.set(requestId, { resolve, frame, left: op.kind === 'create' ? CREATE_ATTEMPTS : 1, timer: undefined })
      this.attempt(requestId)
    })
  }

  settle(reply: AlarmReply): void {
    this.finish(reply.requestId, reply.ok ? { ok: true, data: reply.data } : { ok: false, error: reply.error })
  }

  release(): void {
    for (const id of [...this.pending.keys()]) this.finish(id, HUB_OFFLINE)
  }

  private attempt(requestId: string): void {
    const p = this.pending.get(requestId)
    if (!p) return
    p.left -= 1
    p.timer = this.ctx.clock.setTimeout(() => {
      if (p.left > 0) this.attempt(requestId)
      else this.finish(requestId, HUB_TIMEOUT)
    }, this.timeoutMs)
    if (!this.ctx.send(p.frame)) this.finish(requestId, HUB_OFFLINE)
  }

  private finish(requestId: string, outcome: AlarmOutcome): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    this.ctx.clock.clearTimeout(p.timer)
    p.resolve(outcome)
  }
}
