import { alarmOpSchema, alarmWhenSchema } from '@scherff/protocol'
import type { AlarmOp, AlarmOutcome, AlarmResult, AlarmSummary } from '@scherff/protocol'
import { z } from 'zod'
import type { ToolResult } from './bridge-mcp'

const ACTIONS = ['create', 'list', 'cancel', 'pause', 'resume'] as const

export const alarmTool = {
  name: 'alarm',
  annotations: { title: 'Manage alarms', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  description:
    'Schedule a prompt to be delivered later, once or on a cron schedule, to this session or to a new session. The alarm survives this session and handoffs, and it is delivered by the hub, so the prompt must be self-contained: the receiving session may not remember this one. The hub enforces a minimum interval between runs and refuses schedules that are too frequent. Actions: create, list, cancel, pause, resume. You see and manage only the alarms of this session chain.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS], description: 'What to do' },
      when: {
        type: 'object',
        description:
          'create: exactly one of in (a duration such as 30m), at (a time such as 2026-12-15T09:00) or cron (a five field cron expression); timezone is optional for at and cron',
        properties: {
          in: { type: 'string' },
          at: { type: 'string' },
          cron: { type: 'string' },
          timezone: { type: 'string', description: 'IANA time zone name' },
        },
      },
      prompt: { type: 'string', description: 'create: the text delivered when the alarm fires' },
      title: { type: 'string', description: 'create: short label' },
      new_session: {
        type: 'object',
        description: 'create: start a new session at each run instead of messaging this one',
        properties: {
          cwd: { type: 'string', description: 'Folder the new session starts in' },
          machine_id: { type: 'string', description: 'Machine to start it on, this machine when absent' },
          provider: { type: 'string' },
          account_id: { type: 'string' },
          name: { type: 'string' },
        },
        required: ['cwd'],
      },
      notify: { type: 'boolean', description: 'create: push a notification when it fires' },
      id: { type: 'string', description: 'cancel, pause, resume: the alarm id or a unique prefix' },
    },
    required: ['action'],
  },
}

export const alarmToolArgs = z.strictObject({
  action: z.enum(ACTIONS),
  when: alarmWhenSchema.optional(),
  prompt: z.string().optional(),
  title: z.string().optional(),
  new_session: z
    .strictObject({
      cwd: z.string(),
      machine_id: z.string().optional(),
      provider: z.string().optional(),
      account_id: z.string().optional(),
      name: z.string().optional(),
    })
    .optional(),
  notify: z.boolean().optional(),
  id: z.string().optional(),
})

type AlarmArgs = z.infer<typeof alarmToolArgs>

function targetOf(session: NonNullable<AlarmArgs['new_session']>) {
  return {
    kind: 'new' as const,
    cwd: session.cwd,
    ...(session.machine_id === undefined ? {} : { machineId: session.machine_id }),
    ...(session.provider === undefined ? {} : { provider: session.provider }),
    ...(session.account_id === undefined ? {} : { accountId: session.account_id }),
    ...(session.name === undefined ? {} : { name: session.name }),
  }
}

function draft(a: AlarmArgs): object | string {
  if (a.action === 'list') return { kind: 'list' }
  if (a.action !== 'create') return a.id === undefined ? 'id is required' : { kind: a.action, id: a.id }
  if (a.when === undefined) return 'when is required'
  if (a.prompt === undefined) return 'prompt is required'
  return {
    kind: 'create',
    when: a.when,
    prompt: a.prompt,
    ...(a.title === undefined ? {} : { title: a.title }),
    ...(a.new_session === undefined ? {} : { target: targetOf(a.new_session) }),
    ...(a.notify === undefined ? {} : { notify: a.notify }),
  }
}

export function toAlarmOp(args: unknown): AlarmOp | string {
  const parsed = alarmToolArgs.safeParse(args ?? {})
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')
  const op = draft(parsed.data)
  if (typeof op === 'string') return op
  const checked = alarmOpSchema.safeParse(op)
  return checked.success ? checked.data : checked.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')
}

function line(alarm: AlarmSummary): string {
  const next = alarm.nextRunLocal === undefined ? '' : `, next run ${alarm.nextRunLocal}`
  return `alarm ${alarm.id} "${alarm.title}" ${alarm.recurrence}${next}`
}

export function alarmText(result: AlarmResult): string {
  if (result.kind === 'created') return line(result.alarm)
  if (result.kind === 'list') return result.alarms.length === 0 ? 'no alarms' : result.alarms.map((a) => `${line(a)} [${a.state}]`).join('\n')
  return `alarm ${result.alarm.id} ${result.alarm.state}`
}

const UNKNOWN_OUTCOME = ['hub_timeout', 'hub_offline']

function unknownCreate(code: string): string {
  return `${code}: the hub did not confirm this create, but the alarm may already exist. Do not create it again; call list first to check, and only create it if it is not there.`
}

export async function callAlarmTool(run: (op: AlarmOp) => Promise<AlarmOutcome>, args: unknown): Promise<ToolResult> {
  const op = toAlarmOp(args)
  if (typeof op === 'string') return { content: [{ type: 'text', text: op }], isError: true }
  const outcome = await run(op)
  if (outcome.ok) return { content: [{ type: 'text', text: alarmText(outcome.data) }] }
  const { code, detail } = outcome.error
  if (op.kind === 'create' && (UNKNOWN_OUTCOME.includes(code) || (code === 'internal' && detail === undefined)))
    return { content: [{ type: 'text', text: unknownCreate(code) }], isError: true }
  return { content: [{ type: 'text', text: detail === undefined ? code : `${code}: ${detail}` }], isError: true }
}
