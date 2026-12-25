import {
  LOGIN_CODE_MAX,
  MACHINE_ID,
  MACHINE_NAME_MAX,
  PLUGIN_ACTION_PAYLOAD_MAX_BYTES,
  PLUGIN_NAME,
  TERMINAL_KEYS,
  TERMINAL_TEXT_MAX,
  jsonWithinBytes,
  TOOLKIT_VALUE_MAX,
  CONNECTION_BASE_URL_MAX,
  CONNECTION_KINDS,
  connectionKeySchema,
  connectionLabelSchema,
  hubConnectionSchema,
  modelIdSchema,
  ownAgentInputSchema,
  ownAgentModeSchema,
  memorySettingsSchema,
  toolkitEntrySchema,
  toolkitIdSchema,
  toolkitNameSchema,
  toolkitPluginPartRefSchema,
  toolkitPluginSourceSchema,
  PLUGIN_PARTS_MAX,
  TOOLKIT_LIST_MAX,
  toolkitTargetSchema,
} from '@scherff/protocol'
import { z } from 'zod'
import { alarmLimitsPatchSchema } from './alarms'
import { connectionChecksSchema } from './checks'
import { noticeCodeSchema, noticeParamsSchema } from './i18n/schemas'
import { ulidSchema } from './ids'

const index = z.number().int().nonnegative()
const machineId = z.string().regex(MACHINE_ID)
const provider = z.string().min(1)
const conversationId = ulidSchema
const CONTROL_CHARACTERS = /\p{Cc}/u
const machineName = z
  .string()
  .trim()
  .min(1)
  .max(MACHINE_NAME_MAX)
  .refine((name) => !CONTROL_CHARACTERS.test(name))
const line = z.string().min(1).max(TERMINAL_TEXT_MAX)

export const MODES = ['desk', 'away'] as const
export const MIRROR_LEVELS = ['text', 'summary', 'full'] as const

export const modeSchema = z.enum(MODES)
export const mirrorLevelSchema = z.enum(MIRROR_LEVELS)

export const HANDOFF_MODES = ['confirm', 'wip', 'wipUntracked', 'plain', 'offline'] as const
export const handoffModeSchema = z.enum(HANDOFF_MODES)

export type HandoffMode = z.infer<typeof handoffModeSchema>
export type Mode = z.infer<typeof modeSchema>
export type MirrorLevel = z.infer<typeof mirrorLevelSchema>

const terminalFields = {
  run: line.optional(),
  typed: line.optional(),
  keys: z.array(z.enum(TERMINAL_KEYS)).min(1).max(10).optional(),
  screen: z.boolean().optional(),
}

function hasTerminalInput(input: Record<string, unknown>): boolean {
  return ['run', 'typed', 'keys', 'screen'].some((key) => input[key] !== undefined)
}

export const terminalInputSchema = z.object(terminalFields).refine(hasTerminalInput, { error: 'terminal input is empty' })

export type TerminalInput = z.infer<typeof terminalInputSchema>

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('permission.verdict'), permissionId: ulidSchema, verdict: z.enum(['allow', 'deny']) }),
  z.object({ type: z.literal('permission.choose'), permissionId: ulidSchema, optionId: z.string().min(1) }),
  z.object({ type: z.literal('permission.always'), permissionId: ulidSchema }),
  z.object({ type: z.literal('question.pick'), askId: ulidSchema, index, option: index }),
  z.object({ type: z.literal('question.toggle'), askId: ulidSchema, index, option: index }),
  z.object({ type: z.literal('question.submit'), askId: ulidSchema, index }),
  z.object({ type: z.literal('held.delete'), conversationId, entryId: ulidSchema }),
  z.object({ type: z.literal('held.sendNow'), conversationId }),
  z.object({ type: z.literal('session.resume'), conversationId }),
  z.object({ type: z.literal('session.keepOpen'), conversationId }),
  z.object({ type: z.literal('session.compact'), conversationId }),
  z.object({ type: z.literal('session.setModel'), conversationId, model: modelIdSchema }),
  z.object({ type: z.literal('session.autoAccept'), conversationId, on: z.boolean() }),
  z.object({ type: z.literal('session.subagents'), conversationId, quiet: z.boolean().optional() }),
  z.object({ type: z.literal('session.close'), conversationId, confirm: z.boolean() }),
  z
    .object({ type: z.literal('session.terminal'), conversationId, ...terminalFields, replaceMessageId: ulidSchema.optional() })
    .refine(hasTerminalInput, { error: 'terminal input is empty' }),
  z.object({
    type: z.literal('session.handoff'),
    conversationId,
    target: machineId,
    mode: handoffModeSchema.optional(),
    accountId: z.string().optional(),
  }),
  z.object({
    type: z.literal('session.switchAccount'),
    conversationId,
    accountId: z.string().optional(),
    force: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('session.continueWith'),
    conversationId,
    provider: provider.optional(),
    accountId: z.string().min(1).optional(),
    mode: z.enum(['replace', 'beside']).optional(),
  }),
  z.object({ type: z.literal('message.dismiss'), messageId: ulidSchema }),
  z.object({ type: z.literal('alarm.pause'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.resume'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.cancel'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.delete'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.archive'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.restore'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.remove'), alarmId: ulidSchema }),
  z.object({ type: z.literal('alarm.archiveFinished') }),
  z.object({ type: z.literal('job.archive'), machineId, jobId: z.string().min(1) }),
  z.object({ type: z.literal('job.restore'), machineId, jobId: z.string().min(1) }),
  z.object({ type: z.literal('job.remove'), machineId, jobId: z.string().min(1) }),
  z.object({ type: z.literal('job.archiveFinished') }),
  z.object({ type: z.literal('alarm.settings'), patch: alarmLimitsPatchSchema }),
  z.object({
    type: z.literal('session.start'),
    machineId,
    cwd: z.string().min(1),
    provider: provider.optional(),
    accountId: z.string().optional(),
    name: z.string().optional(),
    ref: z.string().min(1).optional(),
    remember: z.literal(false).optional(),
    model: modelIdSchema.optional(),
  }),
  z.object({
    type: z.literal('session.resumePast'),
    machineId,
    cwd: z.string().min(1),
    sessionId: z.string().min(1),
    provider: provider.optional(),
    accountId: z.string().optional(),
  }),
  z
    .object({ type: z.literal('provider.login'), machineId, provider, accountId: z.string().min(1).optional(), add: z.literal(true).optional() })
    .refine((action) => action.accountId === undefined || action.add === undefined, { error: 'accountId and add exclude each other' }),
  z.object({ type: z.literal('provider.loginCode'), machineId, provider, code: z.string().min(1).max(LOGIN_CODE_MAX) }),
  z.object({ type: z.literal('account.loginStart'), machineId, provider }),
  z.object({ type: z.literal('account.loginCode'), machineId, provider, code: z.string().min(1) }),
  z.object({ type: z.literal('account.loginCancel'), machineId, provider, key: z.string().optional() }),
  z.object({ type: z.literal('account.remove'), machineId, provider, accountId: z.string().min(1), confirm: z.boolean() }),
  z.object({ type: z.literal('trust.answer'), requestId: ulidSchema, trust: z.boolean() }),
  z.object({ type: z.literal('sync.choose'), token: z.string().min(1), choice: z.enum(['local', 'remote']) }),
  z.object({ type: z.literal('settings.mode'), mode: modeSchema }),
  z.object({ type: z.literal('settings.mirror'), level: mirrorLevelSchema }),
  z.object({ type: z.literal('settings.sync'), on: z.boolean() }),
  z.object({ type: z.literal('provider.install'), machineId, provider }),
  z.object({ type: z.literal('ownAgent.add'), machineId, ...ownAgentInputSchema.shape }),
  z.object({ type: z.literal('ownAgent.setMode'), machineId, provider, mode: ownAgentModeSchema.shape.id }),
  z.object({ type: z.literal('ownAgent.remove'), machineId, provider, confirm: z.boolean() }),
  z.object({ type: z.literal('machine.add'), name: machineName }),
  z.object({ type: z.literal('memory.save'), settings: memorySettingsSchema }),
  z.object({ type: z.literal('memory.later') }),
  z.object({
    type: z.literal('memory.moveLink'),
    machineId,
    provider: z.enum(['claude', 'gemini', 'codex', 'agents']),
    accountId: z.string().min(1).max(64),
    entry: z.string().min(1).max(64),
  }),
  z.object({ type: z.literal('memory.widen'), machineId }),
  z.object({ type: z.literal('memory.removeHubCopy'), confirm: z.boolean() }),
  z.object({ type: z.literal('toolkit.save'), entry: toolkitEntrySchema }),
  z.object({
    type: z.literal('toolkit.setSecret'),
    id: toolkitIdSchema,
    field: z.enum(['header', 'env']),
    name: z.string().min(1).max(64),
    value: z.string().max(TOOLKIT_VALUE_MAX),
  }),
  z.object({ type: z.literal('toolkit.check'), id: toolkitIdSchema }),
  z.object({ type: z.literal('toolkit.remove'), id: toolkitIdSchema, confirm: z.boolean() }),
  z.object({ type: z.literal('toolkit.import'), machineId, ...toolkitTargetSchema.shape }),
  z.object({ type: z.literal('toolkit.replace'), machineId, id: toolkitIdSchema, provider, accountId: z.string().min(1).max(64) }),
  z.object({ type: z.literal('toolkit.forget'), machineId, ...toolkitTargetSchema.shape }),
  z.object({ type: z.literal('toolkit.rotateCredential'), machineId }),
  z.object({ type: z.literal('toolkitPlugin.read'), machineId, source: toolkitPluginSourceSchema }),
  z.object({
    type: z.literal('toolkitPlugin.apply'),
    parts: z.array(toolkitPluginPartRefSchema).max(PLUGIN_PARTS_MAX),
    servers: z.array(toolkitNameSchema).max(TOOLKIT_LIST_MAX),
  }),
  z.object({ type: z.literal('toolkitPlugin.cancel') }),
  z.object({ type: z.literal('toolkitPlugin.remove'), id: toolkitIdSchema, confirm: z.boolean() }),
  z.object({
    type: z.literal('connection.save'),
    kind: z.enum(CONNECTION_KINDS),
    label: connectionLabelSchema,
    key: connectionKeySchema.optional(),
    baseUrl: z.string().max(CONNECTION_BASE_URL_MAX).optional(),
    context: z.number().optional(),
  }),
  z.object({ type: z.literal('connection.setMachine'), id: hubConnectionSchema.shape.id, machineId, on: z.boolean() }),
  z.object({ type: z.literal('connection.setCheck'), id: hubConnectionSchema.shape.id, check: connectionChecksSchema.keyof(), on: z.boolean() }),
  z.object({ type: z.literal('connection.remove'), id: hubConnectionSchema.shape.id, confirm: z.boolean() }),
  z.object({ type: z.literal('guard.save'), key: connectionKeySchema }),
  z.object({ type: z.literal('guard.remove') }),
  z.object({ type: z.literal('repo.add'), machineId, label: z.string().min(1), repo: z.string().min(1).max(500) }),
  z.object({
    type: z.literal('plugin.action'),
    plugin: z.string().regex(PLUGIN_NAME),
    kind: z.string().min(1).max(64),
    payload: z
      .unknown()
      .refine((payload) => jsonWithinBytes(payload, PLUGIN_ACTION_PAYLOAD_MAX_BYTES))
      .optional(),
  }),
])

export type Action = z.infer<typeof actionSchema>

export const labelRefSchema = z.union([
  z.strictObject({ code: noticeCodeSchema, params: noticeParamsSchema.optional() }),
  z.strictObject({ text: z.string().min(1) }),
])

export type LabelRef = z.infer<typeof labelRefSchema>

export const actionButtonSchema = z.object({ id: ulidSchema, action: actionSchema, label: labelRefSchema })

export type ActionButton = z.infer<typeof actionButtonSchema>

export const dashboardActionSchema = z.object({ action: actionSchema, label: labelRefSchema })

export type DashboardAction = z.infer<typeof dashboardActionSchema>
