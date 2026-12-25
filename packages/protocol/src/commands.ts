import { z } from 'zod'
import { branchNameSchema, objectIdSchema, WIP_PREFIX } from './ids'
import { gitTargetSchema } from './git'
import { memoryGitUrlSchema } from './memory'
import { modelIdSchema } from './connections'
import { ownAgentInputSchema } from './own-agents'
import { toolkitTargetSchema } from './toolkit'
import { toolkitPluginApplySchema, toolkitPluginReadSchema } from './toolkit-plugins'
import { isSingleLine } from './terminal-line'
import {
  FILE_CHUNK_BYTES,
  LOGIN_CODE_MAX,
  MEMORY_ENTRY_MAX,
  MAX_TRANSCRIPT_LINES,
  OWN_AGENT_MODE_ID_MAX,
  PLUGIN_NET_TIMEOUT_MS,
  SYNC_APPLY_TIMEOUT_MS,
  TERMINAL_KEYS,
  TERMINAL_TEXT_MAX,
  TERM_INPUT_MAX,
} from './limits'

const tag = z.string().min(1)
const streamId = z.string().min(1).max(64)
const singleLine = z.string().min(1).max(TERMINAL_TEXT_MAX).refine(isSingleLine)

export const questionSchema = z.object({
  question: z.string(),
  header: z.string().optional(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
  multiSelect: z.boolean().optional(),
  preview: z.literal(true).optional(),
})

const answerPickSchema = z.union([
  z.object({ option: z.number().int().nonnegative() }),
  z.object({ options: z.array(z.number().int().nonnegative()) }),
  z.object({ text: z.string() }),
])

const syncTargetSchema = gitTargetSchema
  .extend({ branch: branchNameSchema.optional(), sha: objectIdSchema.optional(), refs: z.array(branchNameSchema).min(1) })
  .refine((target) => target.refs.every((ref) => ref.startsWith(WIP_PREFIX) || ref === target.branch))

export const commandArgsSchemas = {
  inbound: z.object({ tag, text: z.string() }),
  verdict: z.object({ tag, requestId: z.string().min(1), behavior: z.enum(['allow', 'deny']), optionId: z.string().min(1).optional() }),
  launch: z.object({
    cwd: z.string().min(1),
    provider: z.string().min(1),
    name: z.string().optional(),
    accountId: z.string().optional(),
    model: modelIdSchema.optional(),
  }),
  resume: z.object({
    cwd: z.string().min(1),
    provider: z.string().min(1),
    sessionId: z.string().min(1),
    accountId: z.string().optional(),
    name: z.string().max(200).optional(),
  }),
  setModel: z.object({ tag, model: modelIdSchema }),
  stop: z.object({ tag }),
  stopIfDetached: z.object({ tag }),
  isDetached: z.object({ tag }),
  subagents: z.object({ tag }),
  close: z.object({ tag, pane: z.string().min(1).optional() }),
  rolloverStart: z.object({ tag, provider: z.string().min(1), accountId: z.string().min(1).optional(), keep: z.boolean() }),
  switchAccount: z.object({ sessionId: z.string().min(1), accountId: z.string().min(1) }),
  loginStart: z.object({}),
  loginCode: z.object({ code: z.string().min(1) }),
  loginCancel: z.object({ key: z.string().min(1).optional() }),
  providerLogin: z
    .object({ provider: z.string().min(1), accountId: z.string().min(1).optional(), add: z.literal(true).optional() })
    .refine((args) => args.accountId === undefined || args.add === undefined, { error: 'accountId and add exclude each other' }),
  providerLoginCode: z.object({ provider: z.string().min(1), code: z.string().min(1).max(LOGIN_CODE_MAX) }),
  accountRemove: z.object({ accountId: z.string().min(1) }),
  handoffPrepare: z.object({ sessionId: z.string().min(1), wip: z.boolean().optional(), untracked: z.boolean().optional() }),
  handoffReceive: z.object({
    sessionId: z.string().min(1),
    targetPath: z.string().min(1),
    git: gitTargetSchema,
    accountId: z.string().optional(),
    name: z.string().max(200).optional(),
    transferId: z.string().min(1).max(64).optional(),
    lines: z.array(z.string()).max(MAX_TRANSCRIPT_LINES).optional(),
    check: z.boolean().optional(),
  }),
  transcriptResend: z.object({ sessionId: z.string().min(1), fromOffset: z.number().int().nonnegative() }),
  isHosted: z.object({ tag, pid: z.number().int().optional() }),
  pastSessions: z.object({
    cwd: z.string().min(1),
    limit: z.number().int().positive().max(500).optional(),
    provider: z.string().min(1).optional(),
  }),
  answerQuestion: z
    .object({ tag, questions: z.array(questionSchema).min(1), picks: z.array(answerPickSchema) })
    .refine((a) => a.picks.length === a.questions.length),
  syncPrepare: z.object({ cwd: z.string().min(1) }),
  syncApply: z.object({
    path: z.string().min(1),
    sessionId: z.string().min(1).max(100).optional(),
    target: syncTargetSchema,
    backupFirst: z.boolean().optional(),
  }),
  localWork: z.object({ path: z.string().min(1), sessionId: z.string().min(1).max(100).optional() }),
  repoAdd: z.object({ label: z.string().min(1), repo: z.string().min(1).max(500) }),
  providerInstall: z.object({ provider: z.string().min(1).max(64) }),
  acpAdd: ownAgentInputSchema,
  acpMode: z.object({ provider: z.string().min(1).max(64), mode: z.string().min(1).max(OWN_AGENT_MODE_ID_MAX) }),
  acpRemove: z.object({ provider: z.string().min(1).max(64) }),
  terminal: z.object({
    tag,
    type: singleLine.optional(),
    text: singleLine.optional(),
    keys: z.array(z.enum(TERMINAL_KEYS)).min(1).max(10).optional(),
    screen: z.boolean().optional(),
  }),
  filePut: z.object({
    tag,
    transferId: z.string().min(1).max(64),
    name: z.string().min(1).max(256),
    offset: z.number().int().nonnegative(),
    data: z.string().max(Math.ceil(FILE_CHUNK_BYTES / 3) * 4),
    done: z.boolean().optional(),
  }),
  fileGet: z.object({ fileId: z.string().min(1).max(64), offset: z.number().int().nonnegative(), length: z.number().int().positive().max(FILE_CHUNK_BYTES) }),
  fileDone: z.object({ fileId: z.string().min(1).max(64), ok: z.boolean(), error: z.string().max(500).optional() }),
  termOpen: z.object({ tag, streamId }),
  termInput: z.object({ streamId, data: z.string().min(1).max(TERM_INPUT_MAX) }),
  termClose: z.object({ streamId }),
  memoryMoveLink: z.object({
    provider: z.enum(['claude', 'gemini', 'codex', 'agents']),
    accountId: z.string().min(1).max(64),
    entry: z.string().min(1).max(MEMORY_ENTRY_MAX),
  }),
  memoryWiden: z.object({}),
  memoryHandover: z.object({ url: memoryGitUrlSchema }),
  toolkitImport: toolkitTargetSchema,
  toolkitReplace: toolkitTargetSchema,
  toolkitForget: toolkitTargetSchema,
  pluginRead: toolkitPluginReadSchema,
  pluginApply: toolkitPluginApplySchema,
} as const

export type CommandName = keyof typeof commandArgsSchemas

export type CommandArgs<N extends CommandName> = z.infer<(typeof commandArgsSchemas)[N]>

export const COMMAND_NAMES = Object.keys(commandArgsSchemas) as CommandName[]

const DEFAULT_TIMEOUT_MS = 15_000

const timeoutOverrides: Partial<Record<CommandName, number>> = {
  launch: 60_000,
  resume: 60_000,
  setModel: 35_000,
  switchAccount: 75_000,
  loginStart: 30_000,
  handoffPrepare: 60_000,
  handoffReceive: 120_000,
  syncPrepare: 60_000,
  syncApply: SYNC_APPLY_TIMEOUT_MS,
  repoAdd: 600_000,
  providerInstall: 600_000,
  acpAdd: 60_000,
  filePut: 30_000,
  fileGet: 30_000,
  termInput: 5_000,
  termClose: 5_000,
  memoryMoveLink: 60_000,
  memoryWiden: 120_000,
  memoryHandover: 600_000,
  toolkitImport: 30_000,
  toolkitReplace: 30_000,
  pluginRead: 3 * PLUGIN_NET_TIMEOUT_MS,
  pluginApply: PLUGIN_NET_TIMEOUT_MS + SYNC_APPLY_TIMEOUT_MS,
}

export const COMMAND_TIMEOUTS_MS = Object.fromEntries(COMMAND_NAMES.map((name) => [name, timeoutOverrides[name] ?? DEFAULT_TIMEOUT_MS])) as Readonly<
  Record<CommandName, number>
>

export const NON_RETRYABLE: ReadonlySet<CommandName> = new Set<CommandName>([
  'launch',
  'resume',
  'switchAccount',
  'loginStart',
  'providerLogin',
  'providerLoginCode',
  'handoffPrepare',
  'handoffReceive',
  'answerQuestion',
  'close',
  'rolloverStart',
  'syncPrepare',
  'syncApply',
  'repoAdd',
  'providerInstall',
  'acpAdd',
  'acpRemove',
  'terminal',
  'filePut',
  'fileDone',
  'termOpen',
  'termInput',
  'termClose',
  'memoryMoveLink',
  'memoryWiden',
  'memoryHandover',
  'toolkitImport',
  'toolkitReplace',
  'toolkitForget',
  'pluginApply',
])
