import { jobOpSchema, JOB_PATTERN_KEYS } from '@scherff/protocol'
import type { JobOp, JobOutcome, JobResult, JobSnapshot } from '@scherff/protocol'
import { z } from 'zod'
import type { ToolResult } from './bridge-mcp'

const WATCH = 'watch_job'
const STOP = 'stop_watching_job'
const LIST = 'list_jobs'
const START = 'start_job'

export const jobTools = [
  {
    name: WATCH,
    annotations: { title: 'Watch job', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      'Register a long running job (a build matrix, a test run, a training) so Scherff reports its progress and tells the user when it fails, finishes, dies or goes quiet. The Scherff agent on this machine does the watching by reading the log file, so it keeps watching after this session ends or is handed off; pass the returned job id on in a handoff note. Counts come from regular expressions matched against single log lines.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short label shown on the job card' },
        log_path: { type: 'string', description: 'Absolute path of the log file the job writes; it may not exist yet' },
        pid: { type: 'number', description: 'Process id of the job; when it exits the job counts as finished, or as died if the total was not reached' },
        total: { type: 'number', description: 'How many items the job will process; reaching this many done lines finishes the job' },
        done_pattern: { type: 'string', description: 'Regular expression; each matching log line counts as one item done' },
        fail_pattern: { type: 'string', description: 'Regular expression; each matching line counts as one failure' },
        diff_pattern: { type: 'string', description: 'Regular expression; each matching line counts as one difference' },
        current_pattern: { type: 'string', description: 'Regular expression; the first capture group of the last matching line is the item being worked on' },
        result_path: { type: 'string', description: 'Absolute path of a file the job writes when it is complete; its appearance finishes the job' },
        silence_minutes: { type: 'number', description: 'Report the job when its log has not grown for this many minutes; the agent default when absent' },
      },
      required: ['name', 'log_path'],
    },
  },
  {
    name: STOP,
    annotations: { title: 'Stop watching job', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Stop watching a job registered with watch_job or started with start_job. The job itself is not touched.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The job id' } },
      required: ['id'],
    },
  },
  {
    name: LIST,
    annotations: { title: 'List watched jobs', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'List the jobs watched on this machine and the jobs this machine started with start_job, with their state and counts, including jobs of earlier sessions.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: START,
    annotations: { title: 'Start job', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description:
      'Start a long running shell command or a file transfer on this machine, or on another one over ssh, detached from this session. The machine that runs it reports to the Scherff hub, so the job card moves and the user is told how it ended even when this machine is off. Print one line per finished item starting with "DONE ", one per failed item starting with "FAIL ", and the current step in lines starting with "NOW ". The command and its output stay on that machine; the log is in ~/.scherff-jobs/<job id>/log there. Give exactly one of command and transfer; a transfer is run with rsync, reports size and speed by itself, and does not send finished files again when started again.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short label shown on the job card' },
        command: { type: 'string', description: 'Shell command or script, run as given by the login shell of that machine' },
        transfer: {
          type: 'object',
          description:
            'Files to copy instead of a command. One side may be host:path or user@host:path, reached with an ssh key; the other is on the machine that runs the job',
          properties: {
            from: { type: 'string', description: 'Source path; a trailing slash copies the contents of a folder' },
            to: { type: 'string', description: 'Destination path' },
          },
          required: ['from', 'to'],
        },
        host: { type: 'string', description: 'ssh destination that logs in with a key, such as user@machine; this machine when absent' },
        cwd: { type: 'string', description: 'Folder to run in; the session folder on this machine, the home folder over ssh when absent' },
        total: {
          type: 'number',
          description: 'With a command: how many items the job will process; ending with fewer DONE and FAIL lines counts as incomplete',
        },
        silence_minutes: { type: 'number', description: 'Report the job when its log has not grown for this many minutes; the hub default when absent' },
      },
      required: ['name'],
    },
  },
]

const count = z.number().int().positive()

const watchArgs = z.strictObject({
  name: z.string().min(1),
  log_path: z.string().min(1),
  pid: count.optional(),
  total: count.optional(),
  done_pattern: z.string().min(1).optional(),
  fail_pattern: z.string().min(1).optional(),
  diff_pattern: z.string().min(1).optional(),
  current_pattern: z.string().min(1).optional(),
  result_path: z.string().min(1).optional(),
  silence_minutes: count.optional(),
})

const startArgs = z.strictObject({
  name: z.string().min(1),
  command: z.string().min(1).optional(),
  transfer: z.strictObject({ from: z.string().min(1), to: z.string().min(1) }).optional(),
  host: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  total: count.optional(),
  silence_minutes: count.optional(),
})

const stopArgs = z.strictObject({ id: z.string().min(1) })
const listArgs = z.strictObject({})

function issues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')
}

function draft(a: z.infer<typeof watchArgs>): object {
  const patterns = Object.fromEntries(
    JOB_PATTERN_KEYS.flatMap((key) => {
      const value = a[`${key}_pattern`]
      return value === undefined ? [] : [[key, value]]
    }),
  )
  return {
    kind: 'watch',
    name: a.name,
    logPath: a.log_path,
    ...(a.pid === undefined ? {} : { pid: a.pid }),
    ...(a.total === undefined ? {} : { total: a.total }),
    ...(Object.keys(patterns).length === 0 ? {} : { patterns }),
    ...(a.result_path === undefined ? {} : { resultPath: a.result_path }),
    ...(a.silence_minutes === undefined ? {} : { silenceMinutes: a.silence_minutes }),
  }
}

function startDraft({ silence_minutes, ...a }: z.infer<typeof startArgs>): object {
  return { kind: 'start', ...a, ...(silence_minutes === undefined ? {} : { silenceMinutes: silence_minutes }) }
}

function parsed(name: string, args: unknown): { ok: true; op: object } | { ok: false; error: string } {
  if (name === START) {
    const a = startArgs.safeParse(args ?? {})
    return a.success ? { ok: true, op: startDraft(a.data) } : { ok: false, error: issues(a.error) }
  }
  if (name === WATCH) {
    const a = watchArgs.safeParse(args ?? {})
    return a.success ? { ok: true, op: draft(a.data) } : { ok: false, error: issues(a.error) }
  }
  if (name === STOP) {
    const a = stopArgs.safeParse(args ?? {})
    return a.success ? { ok: true, op: { kind: 'stop', id: a.data.id } } : { ok: false, error: issues(a.error) }
  }
  if (name === LIST) {
    const a = listArgs.safeParse(args ?? {})
    return a.success ? { ok: true, op: { kind: 'list' } } : { ok: false, error: issues(a.error) }
  }
  return { ok: false, error: `unknown tool ${name}` }
}

export function toJobOp(name: string, args: unknown): JobOp | string {
  const p = parsed(name, args)
  if (!p.ok) return p.error
  const checked = jobOpSchema.safeParse(p.op)
  return checked.success ? checked.data : issues(checked.error)
}

export const isJobTool = (name: string): boolean => jobTools.some((tool) => tool.name === name)

function line(job: JobSnapshot): string {
  const progress = job.total === undefined ? `${String(job.done)} done` : `${String(job.done)} / ${String(job.total)} done`
  const state = job.silent ? `${job.state}, silent` : job.state
  const current = job.current === undefined ? '' : `, current ${job.current}`
  return `job ${job.id} "${job.name}" ${state}: ${progress}, ${String(job.fail)} failed, ${String(job.diff)} different${current}`
}

function listText({ jobs, hubError }: Extract<JobResult, { kind: 'list' }>): string {
  const lines = jobs.map(line)
  if (hubError === undefined) return lines.length === 0 ? 'no jobs' : lines.join('\n')
  const { code, detail } = hubError
  const why = detail === undefined ? code : `${code}: ${detail}`
  const here = lines.length === 0 ? ['no jobs watched on this machine'] : lines
  return [...here, `the jobs the hub watches could not be read: ${why}`].join('\n')
}

export function jobText(result: JobResult): string {
  if (result.kind === 'list') return listText(result)
  if (result.kind === 'started') {
    const where = result.host === undefined ? '' : ` on ${result.host}`
    return `job ${result.id} "${result.name}" started${where}, log ${result.logPath}`
  }
  return line(result.job)
}

export async function callJobTool(run: (op: JobOp) => Promise<JobOutcome>, name: string, args: unknown): Promise<ToolResult> {
  const op = toJobOp(name, args)
  if (typeof op === 'string') return { content: [{ type: 'text', text: op }], isError: true }
  const outcome = await run(op)
  if (outcome.ok) return { content: [{ type: 'text', text: jobText(outcome.data) }] }
  const { code, detail } = outcome.error
  return { content: [{ type: 'text', text: detail === undefined ? code : `${code}: ${detail}` }], isError: true }
}
