import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { JobSnapshot, JobTicketOp } from '@scherff/protocol'
import type { AdapterKv } from '@scherff/sdk'
import { z } from 'zod'
import { hashToken } from '../wire/machine-registry'

const time = z.number().int().nonnegative()

const ticketSchema = z.object({
  machineId: z.string().min(1),
  tag: z.string().min(1),
  name: z.string().min(1),
  tokenHash: z.string().min(1),
  total: z.number().int().positive().optional(),
  silenceMinutes: z.number().int().positive(),
  host: z.string().optional(),
  openedAt: time,
  contactAt: time.optional(),
  log: time.optional(),
})

export type Ticket = z.infer<typeof ticketSchema>
export type OpenOp = Extract<JobTicketOp, { kind: 'open' }>

export interface TicketStore {
  get(id: string): Promise<Ticket | undefined>
  put(id: string, ticket: Ticket): Promise<void>
  delete(id: string): Promise<void>
  list(): Promise<[string, Ticket][]>
}

export const TICKETS_KV = 'job_tickets'

const TOKEN_BYTES = 32

export function ticketStore(kv: AdapterKv): TicketStore {
  return {
    async get(id) {
      const parsed = ticketSchema.safeParse(await kv.get(id))
      return parsed.success ? parsed.data : undefined
    },
    put: (id, ticket) => kv.put(id, ticket),
    delete: (id) => kv.delete(id),
    async list() {
      return (await kv.list('')).flatMap((row): [string, Ticket][] => {
        const parsed = ticketSchema.safeParse(row.value)
        return parsed.success ? [[row.key, parsed.data]] : []
      })
    },
  }
}

export function issueTicket(op: OpenOp, owner: { machineId: string; tag: string }, silenceMinutes: number, now: number) {
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  const ticket: Ticket = {
    ...owner,
    name: op.name,
    tokenHash: hashToken(token),
    ...(op.total === undefined ? {} : { total: op.total }),
    silenceMinutes: op.silenceMinutes ?? silenceMinutes,
    ...(op.host === undefined ? {} : { host: op.host }),
    openedAt: now,
  }
  return { id: randomUUID(), token, ticket }
}

export function tokenMatches(token: string | undefined, tokenHash: string): boolean {
  if (token === undefined) return false
  const presented = Buffer.from(hashToken(token), 'hex')
  const stored = Buffer.from(tokenHash, 'hex')
  return stored.length === presented.length && timingSafeEqual(stored, presented)
}

export function ticketSnapshot(id: string, ticket: Ticket): JobSnapshot {
  return {
    id,
    tag: ticket.tag,
    name: ticket.name,
    state: 'running',
    done: 0,
    fail: 0,
    diff: 0,
    ...(ticket.total === undefined ? {} : { total: ticket.total }),
    ...(ticket.host === undefined ? {} : { host: ticket.host }),
    logPath: `~/.scherff-jobs/${id}/log`,
    silent: false,
    startedAt: ticket.openedAt,
    activityAt: ticket.openedAt,
    updatedAt: ticket.openedAt,
  }
}
