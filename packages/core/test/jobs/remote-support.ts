import { expect } from 'bun:test'
import type { JobTicketOp, JobTicketReply } from '@scherff/protocol'
import { until } from '../support/helpers'
import type { JobRig } from './support'

export interface Ticket {
  id: string
  token: string
}

let asked = 0

export async function ask(r: JobRig, op: JobTicketOp, machine = 'mac'): Promise<JobTicketReply> {
  asked += 1
  const requestId = `req${String(asked)}`
  r.agents[machine]?.send({ type: 'jobTicketRequest', requestId, tag: 't1', op })
  const find = () => (r.agents[machine]?.received as JobTicketReply[] | undefined)?.find((m) => m.requestId === requestId)
  await until(() => find() !== undefined)
  const reply = find()
  if (reply === undefined) throw new Error('the hub did not reply')
  return reply
}

export async function open(r: JobRig, over: { total?: number; host?: string; silenceMinutes?: number } = {}, machine = 'mac'): Promise<Ticket> {
  const reply = await ask(r, { kind: 'open', name: 'matrix', ...over }, machine)
  if (!reply.ok || reply.data.kind !== 'opened') throw new Error('the ticket was not opened')
  return { id: reply.data.id, token: reply.data.token }
}

export function reportRequest(ticket: Ticket, body: string, method = 'POST'): Request {
  return new Request(`http://hub.test/agent/job/${ticket.id}`, {
    method,
    headers: { authorization: `Bearer ${ticket.token}` },
    ...(method === 'POST' ? { body } : {}),
  })
}

export async function post(r: JobRig, ticket: Ticket, fields: Record<string, string | number> = {}): Promise<number> {
  const body = Object.entries({ done: 0, fail: 0, log: 0, ...fields })
    .map(([key, value]) => `${key}=${String(value)}\n`)
    .join('')
  const response = await r.jobs.report(reportRequest(ticket, body), ticket.id)
  await r.jobs.settled()
  return response.status
}

export async function accepted(r: JobRig, ticket: Ticket, fields: Record<string, string | number> = {}): Promise<void> {
  expect(await post(r, ticket, fields)).toBe(204)
}

export async function cards(r: JobRig) {
  return (await r.control.dashboard.state()).jobs
}

export async function pass(r: JobRig, ms: number, step = 1000): Promise<void> {
  for (let left = ms; left > 0; left -= step) {
    r.clock.advance(Math.min(step, left))
    await r.jobs.settled()
  }
}
