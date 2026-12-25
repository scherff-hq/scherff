import { z } from 'zod'
import { accountApiSchema, providerModelSchema } from './connections'
import { CONNECTION_MODELS_MAX, USAGE_ID_MAX, USAGE_LABEL_MAX, USAGE_LIMITS_MAX, USAGE_PLAN_MAX, USAGE_WINDOWS } from './limits'

export const providerCapabilitiesSchema = z.object({
  accounts: z.boolean(),
  usage: z.boolean(),
  context: z.boolean(),
  handoff: z.boolean(),
  rollover: z.boolean(),
  compact: z.boolean(),
  terminal: z.boolean(),
  activity: z.boolean().optional(),
  resume: z.boolean(),
  pastSessions: z.boolean(),
  subagents: z.boolean(),
  login: z.boolean(),
})

export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>

export const providerInfoSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  capabilities: providerCapabilitiesSchema,
})

export type ProviderInfo = z.infer<typeof providerInfoSchema>

export const installableProviderSchema = z.object({ id: z.string().min(1), label: z.string().min(1) })

export type InstallableProvider = z.infer<typeof installableProviderSchema>

export const sessionStatusSchema = z.enum(['idle', 'busy', 'awaiting_permission', 'awaiting_answer', 'ended'])

export const sessionInfoSchema = z.object({
  tag: z.string().min(1),
  provider: z.string().min(1),
  sessionId: z.string().optional(),
  cwd: z.string(),
  name: z.string().optional(),
  branch: z.string().optional(),
  conversationTitle: z.string().optional(),
  transcriptTitle: z.string().optional(),
  transcriptPath: z.string().optional(),
  model: z.string().optional(),
  modelChoice: z.string().optional(),
  contextUsed: z.number().optional(),
  contextLimit: z.number().optional(),
  status: sessionStatusSchema,
  connected: z.boolean(),
  lastSeen: z.number(),
  activeAt: z.number().optional(),
  remote: z.string().optional(),
  pid: z.number().int().optional(),
  account: z.string().optional(),
  pane: z.string().optional(),
  cost: z.object({ usd: z.number().nonnegative().optional(), tokens: z.number().nonnegative() }).optional(),
})

export type SessionInfo = z.infer<typeof sessionInfoSchema>

export const accountSchema = z.object({
  id: z.string().min(1),
  email: z.string().optional(),
  dir: z.string().optional(),
  isDefault: z.boolean(),
  loggedIn: z.literal(false).optional(),
  label: z.string().optional(),
  api: accountApiSchema.optional(),
  models: z.array(providerModelSchema).max(CONNECTION_MODELS_MAX).optional(),
})

export type Account = z.infer<typeof accountSchema>

export const providerAccountSchema = z.object({
  provider: z.string().min(1),
  id: z.string().min(1),
  email: z.string().optional(),
  isDefault: z.boolean(),
  loggedIn: z.boolean().optional(),
  label: z.string().optional(),
  api: accountApiSchema.optional(),
  models: z.array(providerModelSchema).max(CONNECTION_MODELS_MAX).optional(),
})

export type ProviderAccount = z.infer<typeof providerAccountSchema>

export const machineFavoriteSchema = z.object({
  label: z.string().min(1),
  path: z.string().min(1),
  repo: z.string().optional(),
})

export type MachineFavorite = z.infer<typeof machineFavoriteSchema>

const usageWindowSchema = z.object({ utilization: z.number(), resetsAt: z.string().optional() })

export const usageLimitSchema = z.object({
  id: z.string().min(1).max(USAGE_ID_MAX),
  label: z.string().min(1).max(USAGE_LABEL_MAX).optional(),
  window: z.enum(USAGE_WINDOWS),
  utilization: z.number(),
  resetsAt: z.string().optional(),
  scoped: z.literal(true).optional(),
})

export type UsageLimit = z.infer<typeof usageLimitSchema>

export const usageSchema = z.object({
  fiveHour: usageWindowSchema.optional(),
  sevenDay: usageWindowSchema.optional(),
  limits: z.array(usageLimitSchema).max(USAGE_LIMITS_MAX).optional(),
  plan: z.string().max(USAGE_PLAN_MAX).optional(),
})

export type Usage = z.infer<typeof usageSchema>

export const loginResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('saved'), email: z.string() }),
  z.object({ kind: z.literal('duplicate'), email: z.string() }),
  z.object({ kind: z.literal('failed') }),
  z.object({ kind: z.literal('cancelled') }),
])

export type LoginResult = z.infer<typeof loginResultSchema>

const subagentEntrySchema = z.object({
  description: z.string(),
  model: z.string().optional(),
  agentType: z.string().optional(),
  startedAt: z.number(),
  lastActivityAt: z.number(),
  tool: z.string().optional(),
  activity: z.string().optional(),
})

export const subagentSnapshotSchema = z.object({
  now: z.number(),
  runningCount: z.number().int().nonnegative(),
  finishedCount: z.number().int().nonnegative(),
  running: z.array(subagentEntrySchema),
  finished: z.array(subagentEntrySchema),
})

export type SubagentSnapshot = z.infer<typeof subagentSnapshotSchema>

export const pastSessionSchema = z.object({ sessionId: z.string().min(1), cwd: z.string(), title: z.string(), mtime: z.number() })

export type PastSession = z.infer<typeof pastSessionSchema>

export const termViewSchema = z.object({
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  cursorX: z.number().int().nonnegative(),
  cursorY: z.number().int().nonnegative(),
  snapshot: z.string(),
  readOnly: z.boolean().optional(),
})

export type TermView = z.infer<typeof termViewSchema>
