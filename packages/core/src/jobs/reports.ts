import { JOB_REPORT_MAX_BYTES, jobEndState, parseJobReport } from '@scherff/protocol'
import type { JobReport, JobSnapshot } from '@scherff/protocol'
import { bearerToken } from '../wire/ws-server'
import type { JobBoard } from './board'
import { recordKey } from './record'
import { ticketSnapshot, tokenMatches } from './tickets'
import type { Ticket, TicketStore } from './tickets'

export interface ReportDeps {
  board: JobBoard
  tickets: TicketStore
  now: () => number
}

interface Sample {
  at: number
  bytes: number
}

const RATE_WINDOW_MS = 60_000
const SECOND_MS = 1000
const MINUTE_MS = 60_000

class RateMeter {
  private readonly samples = new Map<string, Sample[]>()

  rate(id: string, sample: Sample, base: Sample): number {
    const kept = [...(this.samples.get(id) ?? [base]), sample]
    while (kept.length > 2 && (kept[0]?.at ?? sample.at) < sample.at - RATE_WINDOW_MS) kept.shift()
    this.samples.set(id, kept)
    const first = kept[0] ?? sample
    if (sample.at <= first.at) return 0
    return Math.max(0, ((sample.bytes - first.bytes) * SECOND_MS) / (sample.at - first.at))
  }

  forget(id: string): void {
    this.samples.delete(id)
  }
}

async function boundedText(request: Request): Promise<string | undefined> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > JOB_REPORT_MAX_BYTES) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function lastSample(ticket: Ticket, previous: JobSnapshot | undefined): Sample {
  if (previous?.transfer === undefined) return { at: ticket.openedAt, bytes: 0 }
  return { at: previous.updatedAt, bytes: previous.transfer.bytes }
}

function endOf(report: JobReport, total: number | undefined, now: number): Partial<JobSnapshot> {
  if (report.exit === undefined) return {}
  const end = jobEndState({ done: report.done, fail: report.fail, total, exitCode: report.exit })
  return { ...end, exitCode: report.exit, endedAt: now }
}

const answer = (status: number): Response => new Response(null, { status })

export class Reports {
  private readonly meter = new RateMeter()

  constructor(private readonly deps: ReportDeps) {}

  async receive(request: Request, id: string): Promise<Response> {
    if (request.method !== 'POST') return answer(405)
    const text = await boundedText(request)
    if (text === undefined) return answer(413)
    const token = bearerToken(request)
    return answer(await this.deps.board.exclusive(() => this.accept(id, token, parseJobReport(text))))
  }

  forget(id: string): void {
    this.meter.forget(id)
  }

  private async accept(id: string, token: string | undefined, report: JobReport | undefined): Promise<number> {
    const ticket = await this.deps.tickets.get(id)
    if (ticket === undefined) return this.afterEnd(id, token, report)
    if (!tokenMatches(token, ticket.tokenHash) || !(await this.deps.board.knows(ticket.machineId))) return 401
    if (report === undefined) return 400
    await this.apply(id, ticket, report)
    return 204
  }

  private async afterEnd(id: string, token: string | undefined, report: JobReport | undefined): Promise<number> {
    const record = await this.deps.board.find(id)
    if (record?.remote === undefined) return 404
    if (!tokenMatches(token, record.remote.tokenHash)) return 401
    return record.remote.endedByExit === true && report?.exit !== undefined ? 204 : 410
  }

  private async apply(id: string, ticket: Ticket, report: JobReport): Promise<void> {
    const { board, tickets, now } = this.deps
    const at = now()
    const previous = (await board.load(recordKey(ticket.machineId, id)))?.job
    const job = this.snapshot(id, ticket, report, previous, at)
    const ended = report.exit !== undefined
    await board.apply(ticket.machineId, job, { tokenHash: ticket.tokenHash, ...(ended ? { endedByExit: true } : {}) })
    if (!ended) return tickets.put(id, { ...ticket, contactAt: at, log: report.log })
    await tickets.delete(id)
    this.meter.forget(id)
  }

  private snapshot(id: string, ticket: Ticket, report: JobReport, previous: JobSnapshot | undefined, now: number): JobSnapshot {
    const grew = previous === undefined || report.log !== ticket.log
    const activityAt = grew ? now : previous.activityAt
    const current = report.now ?? previous?.current
    const { bytes, total } = report
    const rate = bytes === undefined ? 0 : this.meter.rate(id, { at: now, bytes }, lastSample(ticket, previous))
    return {
      ...ticketSnapshot(id, ticket),
      done: report.done,
      fail: report.fail,
      ...(current === undefined ? {} : { current }),
      ...(bytes === undefined || total === undefined ? {} : { transfer: { bytes, total, rate } }),
      silent: report.exit === undefined && now - activityAt >= ticket.silenceMinutes * MINUTE_MS,
      activityAt,
      updatedAt: now,
      ...endOf(report, ticket.total, now),
    }
  }
}
