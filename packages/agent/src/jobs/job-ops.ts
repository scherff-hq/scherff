import { JOB_LIST_MAX, type AgentError, type JobOp, type JobOutcome, type JobSnapshot, type JobTicketOp } from '@scherff/protocol'
import type { AgentParts } from '../agent/parts'
import type { JobTicketOutcome } from '../core/job-tickets'
import { startJob } from './starter'

export interface JobHub {
  onJobTicket(tag: string, op: JobTicketOp): Promise<JobTicketOutcome>
}

async function listJobs(all: JobSnapshot[], tag: string, hub: JobHub): Promise<JobOutcome> {
  const local = all.slice(-JOB_LIST_MAX)
  const remote = await hub.onJobTicket(tag, { kind: 'list' })
  if (remote.ok && remote.data.kind === 'list') {
    return { ok: true, data: { kind: 'list', jobs: [...remote.data.jobs.slice(0, JOB_LIST_MAX - local.length), ...local] } }
  }
  const hubError: AgentError = remote.ok ? { code: 'internal' } : remote.error
  return { ok: true, data: { kind: 'list', jobs: local, hubError } }
}

async function stopJob(parts: AgentParts, id: string, tag: string, hub: JobHub): Promise<JobOutcome> {
  const local = parts.jobs.stop(id)
  if (local.ok || local.error.code !== 'job_unknown') return local
  const remote = await hub.onJobTicket(tag, { kind: 'stop', id })
  if (!remote.ok) return remote
  return remote.data.kind === 'stopped' ? { ok: true, data: remote.data } : local
}

export async function runJobOp(parts: AgentParts, hub: () => JobHub, tag: string, op: JobOp): Promise<JobOutcome> {
  if (op.kind === 'watch') return await parts.jobs.watch(tag, op)
  if (op.kind === 'stop') return await stopJob(parts, op.id, tag, hub())
  if (op.kind === 'list') return await listJobs(parts.jobs.list(), tag, hub())
  const cwd = parts.table.list().find((s) => s.tag === tag)?.cwd
  return await startJob(op, {
    hubUrl: parts.options.config.hubUrl,
    ticket: (request) => hub().onJobTicket(tag, request),
    ...(cwd === undefined ? {} : { cwd }),
  })
}
