import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { AgentError, AgentErrorCode, JobOp, JobOutcome, JobTicketOp } from '@scherff/protocol'
import type { JobTicketOutcome } from '../core/job-tickets'
import { errorText } from '../util/exec'
import { runScript, type ScriptRun } from './run-script'
import { START_EXIT, startScript, type ReportPace } from './start-script'
import { transferScript } from './transfer'

export type StartOp = Extract<JobOp, { kind: 'start' }>

export interface StartSession {
  cwd?: string
  hubUrl: string
  ticket(op: JobTicketOp): Promise<JobTicketOutcome>
  env?: Record<string, string | undefined>
  pace?: ReportPace
  timeoutMs?: number
}

interface Work {
  command: string
  transfer: boolean
}

interface Launch extends Work {
  op: StartOp
  cwd: string | undefined
  id: string
  token: string
}

const SCRIPT_TIMEOUT_MS = 40_000
const DETAIL_MAX = 300
const SSH_EXIT = 255

export function reportUrl(hubUrl: string, id: string): string {
  return `${hubUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '')}/job/${id}`
}

const refused = (code: AgentErrorCode, detail: string): JobOutcome => ({ ok: false, error: { code, detail } })

function workingDir(op: StartOp, sessionCwd: string | undefined): string | undefined {
  if (op.host !== undefined) return op.cwd
  if (sessionCwd === undefined) return op.cwd?.startsWith('/') === true ? op.cwd : undefined
  return op.cwd === undefined ? sessionCwd : resolve(sessionCwd, op.cwd)
}

function exitError(run: ScriptRun, remote: boolean): AgentErrorCode {
  if (run.code === START_EXIT.noCurl) return 'job_no_curl'
  if (run.code === START_EXIT.noReport) return 'job_hub_unreachable'
  if (run.code === START_EXIT.noFolder) return 'job_bad_path'
  return remote && run.code === SSH_EXIT ? 'job_ssh_failed' : 'job_start_failed'
}

function failureOf(run: ScriptRun, remote: boolean, token: string): AgentError | undefined {
  if (run.timedOut) return { code: 'job_start_failed', detail: 'the start did not finish in time' }
  if (run.code === 0 && run.out.split('\n').includes('started')) return undefined
  const last = run.err.trim().split('\n').at(-1) ?? ''
  return { code: exitError(run, remote), detail: last.replaceAll(token, '***').slice(0, DETAIL_MAX) }
}

async function launch({ op, command, transfer, cwd, id, token }: Launch, session: StartSession): Promise<AgentError | undefined> {
  const { host } = op
  const cmd = host === undefined ? ['sh', '-s'] : ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '--', host, 'sh', '-s']
  try {
    const script = startScript({
      id,
      token,
      url: reportUrl(session.hubUrl, id),
      command,
      transfer,
      delimiter: `SCHERFF_${randomUUID().replaceAll('-', '')}`,
      ...(cwd === undefined ? {} : { cwd }),
      ...(session.pace === undefined ? {} : { pace: session.pace }),
    })
    const run = await runScript(cmd, script, session.env ?? process.env, session.timeoutMs ?? SCRIPT_TIMEOUT_MS)
    return failureOf(run, host !== undefined, token)
  } catch (e) {
    return { code: 'job_start_failed', detail: errorText(e).replaceAll(token, '***').slice(0, DETAIL_MAX) }
  }
}

function openTicket({ name, host, total, silenceMinutes }: StartOp): JobTicketOp {
  return {
    kind: 'open',
    name,
    ...(host === undefined ? {} : { host }),
    ...(total === undefined ? {} : { total }),
    ...(silenceMinutes === undefined ? {} : { silenceMinutes }),
  }
}

function workOf({ command, transfer }: StartOp): Work | { error: JobOutcome } {
  if (command !== undefined) return { command, transfer: false }
  const built = transfer === undefined ? undefined : transferScript(transfer)
  if (built === undefined) return { error: refused('job_start_failed', 'give a command or a transfer') }
  return built.ok ? { command: built.script, transfer: true } : { error: refused('job_bad_path', built.detail) }
}

export async function startJob(op: StartOp, session: StartSession): Promise<JobOutcome> {
  const { host, name } = op
  const work = workOf(op)
  if ('error' in work) return work.error
  const cwd = workingDir(op, session.cwd)
  if (host === undefined && cwd === undefined) return refused('job_bad_path', 'the session folder is unknown, give an absolute cwd')
  const ticket = await session.ticket(openTicket(op))
  if (!ticket.ok) return ticket
  if (ticket.data.kind !== 'opened') return refused('job_start_failed', 'the hub gave no ticket')
  const { id, token } = ticket.data
  const error = await launch({ ...work, op, cwd, id, token }, session)
  if (error !== undefined) {
    await session.ticket({ kind: 'stop', id, discard: true })
    return { ok: false, error }
  }
  return { ok: true, data: { kind: 'started', id, name, logPath: `~/.scherff-jobs/${id}/log`, ...(host === undefined ? {} : { host }) } }
}
