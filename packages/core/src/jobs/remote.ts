import { JOB_LIST_MAX } from '@scherff/protocol'
import type { AgentError, JobSnapshot, JobTicketOp, JobTicketRequest, JobTicketResult } from '@scherff/protocol'
import type { JobsConfig } from '../config/hub-config'
import type { Links } from '../links/links'
import type { AdapterKv } from '@scherff/sdk'
import type { Clock } from '../util/clock'
import type { JobBoard } from './board'
import { recordKey } from './record'
import { Reports } from './reports'
import { issueTicket, ticketSnapshot, ticketStore } from './tickets'
import type { Ticket, TicketStore } from './tickets'

export interface RemoteOptions {
  board: JobBoard
  kv: AdapterKv
  links: Links
  clock: Clock
  config: JobsConfig
  failure: (e: unknown) => void
}

type Outcome = { ok: true; data: JobTicketResult } | { ok: false; error: AgentError }

const SECOND_MS = 1000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

const refused = (code: AgentError['code']): Outcome => ({ ok: false, error: { code } })

function closed(job: JobSnapshot, state: 'stopped' | 'died', now: number): JobSnapshot {
  const next: JobSnapshot = { ...job, state, silent: false, updatedAt: now, endedAt: now }
  delete next.unreachable
  return next
}

export class RemoteJobs {
  private readonly tickets: TicketStore
  private readonly reports: Reports
  private detach: (() => void) | undefined
  private timer: unknown
  private since: number
  private checking = false

  constructor(private readonly options: RemoteOptions) {
    this.tickets = ticketStore(options.kv)
    this.reports = new Reports({ board: options.board, tickets: this.tickets, now: () => options.clock.now() })
    this.since = options.clock.now()
  }

  report(request: Request, id: string): Promise<Response> {
    return this.reports.receive(request, id)
  }

  attach(): void {
    this.stop()
    this.since = this.options.clock.now()
    this.detach = this.options.links.onMessage('jobTicketRequest', (machineId, msg) => {
      this.serve(machineId, msg).catch(this.options.failure)
    })
    this.schedule()
  }

  stop(): void {
    this.detach?.()
    this.detach = undefined
    if (this.timer !== undefined) this.options.clock.clearTimeout(this.timer)
    this.timer = undefined
  }

  private async serve(machineId: string, msg: JobTicketRequest): Promise<void> {
    const outcome = await this.options.board.exclusive(() => this.run(machineId, msg.tag, msg.op))
    this.options.links.jobTicketReply(machineId, { requestId: msg.requestId, ...outcome })
  }

  private run(machineId: string, tag: string, op: JobTicketOp): Promise<Outcome> {
    if (op.kind === 'list') return this.list(machineId)
    if (op.kind === 'stop') return this.stopJob(machineId, op)
    return this.open(machineId, tag, op)
  }

  private async open(machineId: string, tag: string, op: Extract<JobTicketOp, { kind: 'open' }>): Promise<Outcome> {
    const { clock, config } = this.options
    const { id, token, ticket } = issueTicket(op, { machineId, tag }, config.silenceMinutes, clock.now())
    await this.tickets.put(id, ticket)
    return { ok: true, data: { kind: 'opened', id, token } }
  }

  private async list(machineId: string): Promise<Outcome> {
    const jobs = (await this.options.board.records())
      .filter((r) => r.machineId === machineId && r.remote !== undefined && r.deletedAt === undefined)
      .map((r) => r.job)
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return { ok: true, data: { kind: 'list', jobs: jobs.slice(0, JOB_LIST_MAX) } }
  }

  private async stopJob(machineId: string, { id, discard }: Extract<JobTicketOp, { kind: 'stop' }>): Promise<Outcome> {
    const { board, clock } = this.options
    const ticket = await this.tickets.get(id)
    const record = await board.load(recordKey(machineId, id))
    if (ticket?.machineId !== machineId) return refused(record?.remote === undefined ? 'job_unknown' : 'job_ended')
    const job = closed(record?.job ?? ticketSnapshot(id, ticket), 'stopped', clock.now())
    if (discard === true) await board.discard(recordKey(machineId, id))
    else if (record !== undefined) await board.apply(machineId, job)
    await this.drop(id)
    return { ok: true, data: { kind: 'stopped', job } }
  }

  private schedule(): void {
    this.timer = this.options.clock.setTimeout(() => {
      this.schedule()
      if (this.checking) return
      this.checking = true
      this.options.board
        .exclusive(() => this.check())
        .catch(this.options.failure)
        .finally(() => {
          this.checking = false
        })
    }, this.options.config.checkSeconds * SECOND_MS)
  }

  private async check(): Promise<void> {
    for (const [id, ticket] of await this.tickets.list()) await this.checkTicket(id, ticket)
  }

  private async checkTicket(id: string, ticket: Ticket): Promise<void> {
    const { board, clock, config } = this.options
    const now = clock.now()
    if (ticket.contactAt === undefined) {
      if (now - ticket.openedAt >= HOUR_MS) await this.drop(id)
      return
    }
    const quiet = now - Math.max(ticket.contactAt, this.since)
    const job = (await board.load(recordKey(ticket.machineId, id)))?.job
    if (now - ticket.contactAt >= config.ticketDays * DAY_MS) {
      if (job !== undefined) await board.apply(ticket.machineId, { ...closed(job, 'died', now), reason: 'lost' })
      await this.drop(id)
    } else if (job !== undefined && job.unreachable !== true && quiet >= config.contactLostSeconds * SECOND_MS) {
      await board.apply(ticket.machineId, { ...job, unreachable: true })
    }
  }

  private async drop(id: string): Promise<void> {
    await this.tickets.delete(id)
    this.reports.forget(id)
  }
}
