import { z } from 'zod'
import { alarmReplySchema, alarmRequestSchema } from './alarms'
import { commandArgsSchemas, COMMAND_NAMES, type CommandArgs, type CommandName } from './commands'
import { agentErrorSchema, noticeSchema } from './errors'
import { mirrorEventSchema, hookEventSchema, permissionRequestSchema, recapSchema } from './events'
import {
  CONNECTION_KIND_ID_MAX,
  FILE_OFFER_MAX_BYTES,
  HELLO_CONNECTION_KINDS_MAX,
  LOGIN_CODE_MAX,
  LOGIN_EMAIL_MAX,
  LOGIN_FAILURE_CODES,
  LOGIN_REASON_MAX,
  LOGIN_URL_MAX,
  MAX_HELLO_SESSIONS,
  MAX_INSTALLABLE_PROVIDERS,
  MAX_MIRROR_EVENTS,
  MAX_PROVIDER_ACCOUNTS,
  MAX_PROVIDERS,
  MAX_TRANSCRIPT_LINES,
  OWN_AGENTS_MAX,
  SYNC_NAME_MAX,
} from './limits'
import { jobTicketReplySchema, jobTicketRequestSchema, jobUpdateSchema } from './jobs'
import { memorySettingsMessageSchema, memoryStatusMessageSchema } from './memory'
import { toolkitSettingsMessageSchema, toolkitStatusMessageSchema } from './toolkit'
import { ownAgentSchema } from './own-agents'
import { pluginMessageSchema } from './plugin'
import {
  accountSchema,
  installableProviderSchema,
  loginResultSchema,
  machineFavoriteSchema,
  providerAccountSchema,
  providerInfoSchema,
  sessionInfoSchema,
  usageSchema,
} from './session'

const requestId = z.string().min(1)
const tag = z.string().min(1)
const streamId = z.string().min(1).max(64)

export const helloSchema = z.object({
  type: z.literal('hello'),
  protocol: z.number().int().nonnegative(),
  machineId: z.string().min(1),
  name: z.string().min(1),
  version: z.string(),
  sessions: z.array(sessionInfoSchema).max(MAX_HELLO_SESSIONS),
  providers: z.array(providerInfoSchema).max(MAX_PROVIDERS),
  accounts: z.array(accountSchema),
  providerAccounts: z.array(providerAccountSchema).max(MAX_PROVIDER_ACCOUNTS).optional(),
  installable: z.array(installableProviderSchema).max(MAX_INSTALLABLE_PROVIDERS).optional(),
  ownAgents: z.array(ownAgentSchema).max(OWN_AGENTS_MAX).optional(),
  favorites: z.array(machineFavoriteSchema),
  permissions: z.array(z.object({ tag, request: permissionRequestSchema })).optional(),
  interrupted: z
    .array(z.object({ sessionId: z.string().min(1), cwd: z.string().min(1) }))
    .max(MAX_HELLO_SESSIONS)
    .optional(),
  memory: z.literal(true).optional(),
  toolkit: z.literal(true).optional(),
  toolkitPlugins: z.literal(true).optional(),
  connections: z.literal(true).optional(),
  hubConnections: z.literal(true).optional(),
  connectionKinds: z.array(z.string().max(CONNECTION_KIND_ID_MAX)).max(HELLO_CONNECTION_KINDS_MAX).optional(),
})

export const accountsMessageSchema = z.object({
  type: z.literal('accounts'),
  accounts: z.array(accountSchema),
  providerAccounts: z.array(providerAccountSchema).max(MAX_PROVIDER_ACCOUNTS).optional(),
  providers: z.array(providerInfoSchema).max(MAX_PROVIDERS).optional(),
  installable: z.array(installableProviderSchema).max(MAX_INSTALLABLE_PROVIDERS).optional(),
  ownAgents: z.array(ownAgentSchema).max(OWN_AGENTS_MAX).optional(),
})

export const sessionEventSchema = z.object({
  type: z.literal('sessionEvent'),
  event: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('hook'),
      hookId: z.string().min(1).optional(),
      hook: hookEventSchema,
      session: sessionInfoSchema.optional(),
      recap: recapSchema.optional(),
    }),
    z.object({ kind: z.literal('bridge'), session: sessionInfoSchema, expected: z.boolean().optional() }),
    z.object({ kind: z.literal('permission'), tag, request: permissionRequestSchema }),
  ]),
})

export const mirrorSchema = z.object({ type: z.literal('mirror'), tag, events: z.array(mirrorEventSchema).max(MAX_MIRROR_EVENTS) })

export const transcriptAppendSchema = z.object({
  type: z.literal('transcriptAppend'),
  sessionId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  lines: z.array(z.string()).max(MAX_TRANSCRIPT_LINES),
  reset: z.boolean().optional(),
})

export const transcriptOffsetsSchema = z.object({
  type: z.literal('transcriptOffsets'),
  offsets: z.array(z.object({ sessionId: z.string().min(1), offset: z.number().int().nonnegative() })).max(MAX_HELLO_SESSIONS),
})

export const usageMessageSchema = z.object({
  type: z.literal('usage'),
  entries: z.array(z.object({ accountId: z.string().min(1), usage: usageSchema.optional(), missing: z.literal(true).optional() })),
  providerEntries: z
    .array(z.object({ provider: z.string().min(1), accountId: z.string().min(1), usage: usageSchema.optional(), missing: z.literal(true).optional() }))
    .max(MAX_PROVIDER_ACCOUNTS)
    .optional(),
})

export const loginMessageSchema = z.object({
  type: z.literal('login'),
  event: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('url'), url: z.string() }),
    z.object({ kind: z.literal('done'), result: loginResultSchema }),
  ]),
})

export const loginPromptSchema = z.object({
  type: z.literal('loginPrompt'),
  provider: z.string().min(1),
  url: z.string().min(1).max(LOGIN_URL_MAX),
  userCode: z.string().min(1).max(LOGIN_CODE_MAX).optional(),
})

export const providerLoginResultSchema = z.object({
  type: z.literal('loginResult'),
  provider: z.string().min(1),
  ok: z.boolean(),
  reason: z.string().max(LOGIN_REASON_MAX).optional(),
  code: z.enum(LOGIN_FAILURE_CODES).optional(),
  email: z.string().max(LOGIN_EMAIL_MAX).optional(),
  accountId: z.string().min(1).optional(),
})

export const resultSchema = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('result'), requestId, ok: z.literal(true), data: z.unknown().optional() }),
  z.object({ type: z.literal('result'), requestId, ok: z.literal(false), error: agentErrorSchema }),
])

export const pingSchema = z.object({ type: z.literal('ping'), id: z.number().int() })

export const pongSchema = z.object({ type: z.literal('pong'), id: z.number().int() })

const commandOptions = COMMAND_NAMES.map((name) => z.object({ type: z.literal('command'), requestId, name: z.literal(name), args: commandArgsSchemas[name] }))

export const commandSchema = z.discriminatedUnion('name', commandOptions as unknown as [(typeof commandOptions)[number], ...(typeof commandOptions)[number][]])

export const hookReplySchema = z.object({ type: z.literal('hookReply'), hookId: z.string().min(1), response: z.record(z.string(), z.unknown()).optional() })

export const syncRequestSchema = z.object({
  type: z.literal('syncRequest'),
  requestId,
  cwd: z.string().min(1),
  choice: z.enum(['local', 'remote']).optional(),
  token: z.string().max(100).optional(),
  remote: z.string().min(1).max(500).optional(),
})

export const syncReplySchema = z.object({
  type: z.literal('syncReply'),
  requestId,
  notices: z.array(noticeSchema).max(8).optional(),
  choice: z.object({ name: z.string().max(SYNC_NAME_MAX), token: z.string().max(100) }).optional(),
})

export const trustRequestSchema = z.object({ type: z.literal('trustRequest'), requestId, cwd: z.string().min(1).max(4096) })

export const trustCancelSchema = z.object({ type: z.literal('trustCancel'), requestId })

export const trustReplySchema = z.object({ type: z.literal('trustReply'), requestId, trust: z.boolean() })

export const fileOfferSchema = z.object({
  type: z.literal('fileOffer'),
  fileId: z.string().min(1).max(64),
  tag,
  name: z.string().min(1).max(256),
  size: z.number().int().nonnegative().max(FILE_OFFER_MAX_BYTES),
  caption: z.string().max(1024).optional(),
})

export const favoritesMessageSchema = z.object({ type: z.literal('favorites'), favorites: z.array(machineFavoriteSchema) })

export const rolloverSchema = z.object({
  type: z.literal('rollover'),
  tag,
  toTitle: z.string().max(200),
  toTag: tag.optional(),
  toProvider: z.string().min(1).optional(),
  keep: z.boolean().optional(),
})

export const rolloverFailedSchema = z.object({ type: z.literal('rolloverFailed'), tag, toProvider: z.string().min(1), error: agentErrorSchema })

export const termDataSchema = z.object({ type: z.literal('termData'), streamId, data: z.string() })

export const termResetSchema = z.object({
  type: z.literal('termReset'),
  streamId,
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  cursorX: z.number().int().nonnegative(),
  cursorY: z.number().int().nonnegative(),
  snapshot: z.string(),
})

export const termEndSchema = z.object({ type: z.literal('termEnd'), streamId })

export const agentToHubSchema = z.union([
  helloSchema,
  accountsMessageSchema,
  sessionEventSchema,
  mirrorSchema,
  transcriptAppendSchema,
  usageMessageSchema,
  loginMessageSchema,
  loginPromptSchema,
  providerLoginResultSchema,
  resultSchema,
  syncRequestSchema,
  trustRequestSchema,
  trustCancelSchema,
  fileOfferSchema,
  favoritesMessageSchema,
  rolloverSchema,
  rolloverFailedSchema,
  termDataSchema,
  termResetSchema,
  termEndSchema,
  pluginMessageSchema,
  alarmRequestSchema,
  jobUpdateSchema,
  jobTicketRequestSchema,
  memoryStatusMessageSchema,
  toolkitStatusMessageSchema,
  pingSchema,
  pongSchema,
])

export const hubToAgentSchema = z.union([
  commandSchema,
  hookReplySchema,
  syncReplySchema,
  trustReplySchema,
  transcriptOffsetsSchema,
  pluginMessageSchema,
  alarmReplySchema,
  jobTicketReplySchema,
  memorySettingsMessageSchema,
  toolkitSettingsMessageSchema,
  pingSchema,
  pongSchema,
])

export type Hello = z.infer<typeof helloSchema>
export type InterruptedSession = NonNullable<Hello['interrupted']>[number]
export type SessionEvent = z.infer<typeof sessionEventSchema>
export type ResultMessage = z.infer<typeof resultSchema>
export type SyncReply = z.infer<typeof syncReplySchema>
export type HookReply = z.infer<typeof hookReplySchema>
export type TranscriptOffsets = z.infer<typeof transcriptOffsetsSchema>
export type TranscriptAppend = z.infer<typeof transcriptAppendSchema>
export type AgentToHub = z.infer<typeof agentToHubSchema>

export type Command = { [N in CommandName]: { type: 'command'; requestId: string; name: N; args: CommandArgs<N> } }[CommandName]

export type HubToAgent = Exclude<z.infer<typeof hubToAgentSchema>, { type: 'command' }> | Command
