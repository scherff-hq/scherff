import type { AgentError, JobTicketOp, JobTicketReply, JobTicketRequest, JobTicketResult } from '@scherff/protocol'
import type { CoreContext } from './context'

export type JobTicketOutcome = { ok: true; data: JobTicketResult } | { ok: false; error: AgentError }

export const JOB_TICKET_TIMEOUT_MS = 10_000

const HUB_OFFLINE: JobTicketOutcome = { ok: false, error: { code: 'hub_offline' } }
const HUB_TIMEOUT: JobTicketOutcome = { ok: false, error: { code: 'hub_timeout' } }

export class JobTickets {
  private readonly pending = new Map<string, (outcome: JobTicketOutcome) => void>()

  constructor(private readonly ctx: CoreContext) {}

  request(tag: string, op: JobTicketOp): Promise<JobTicketOutcome> {
    const requestId = this.ctx.newId()
    return new Promise<JobTicketOutcome>((resolve) => {
      const timer = this.ctx.clock.setTimeout(() => {
        this.pending.get(requestId)?.(HUB_TIMEOUT)
      }, JOB_TICKET_TIMEOUT_MS)
      this.pending.set(requestId, (outcome) => {
        this.pending.delete(requestId)
        this.ctx.clock.clearTimeout(timer)
        resolve(outcome)
      })
      const frame: JobTicketRequest = { type: 'jobTicketRequest', requestId, tag, op }
      if (!this.ctx.send(frame)) this.pending.get(requestId)?.(HUB_OFFLINE)
    })
  }

  settle(reply: JobTicketReply): void {
    this.pending.get(reply.requestId)?.(reply.ok ? { ok: true, data: reply.data } : { ok: false, error: reply.error })
  }

  release(): void {
    this.pending.forEach((finish) => {
      finish(HUB_OFFLINE)
    })
  }
}
