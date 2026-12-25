import {
  accountApiSchema,
  connectionModelSchema,
  hubConnectionSchema,
  installableProviderSchema,
  ownAgentSchema,
  memorySettingsSchema,
  memoryStatusSchema,
  PLUGIN_NAME,
  providerInfoSchema,
  providerModelSchema,
  toolkitEntrySchema,
  toolkitStatusSchema,
  usageSchema,
} from '@scherff/protocol'
import { z } from 'zod'
import { toolkitPluginPanelSchema } from './toolkit-plugins'
import { connectionChecksSchema } from './checks'
import { alarmEntrySchema, alarmLimitsSchema } from './alarms'
import { jobEntrySchema } from './jobs'
import { actionSchema, dashboardActionSchema, labelRefSchema, mirrorLevelSchema, modeSchema } from './actions'
import { ulidSchema } from './ids'
import { providerCapabilitiesSchema } from './model'

const accountSchema = z.object({
  id: z.string(),
  label: z.string(),
  isDefault: z.boolean(),
  usage: usageSchema.optional(),
  usageMissing: z.literal(true).optional(),
  api: accountApiSchema.optional(),
  models: z.array(providerModelSchema).optional(),
  lastModel: z.string().optional(),
  removable: z.boolean(),
  loggedOut: z.literal(true).optional(),
  loggedIn: z.literal(true).optional(),
  last: z.literal(true).optional(),
})

const sessionEntrySchema = z.object({
  conversationId: ulidSchema,
  title: z.string(),
  status: z.string(),
  machineId: z.string(),
  machineName: z.string(),
  provider: z.string().min(1),
  capabilities: providerCapabilitiesSchema,
  account: z.string().optional(),
  model: z.string().optional(),
  models: z.array(providerModelSchema).optional(),
  context: z.object({ used: z.number(), limit: z.number() }).optional(),
  cost: z.object({ usd: z.number().optional(), tokens: z.number() }).optional(),
  autoAccept: z.boolean().optional(),
  offline: z.literal(true).optional(),
  actions: z.array(dashboardActionSchema),
})

const machineEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  online: z.boolean(),
  favorites: z.array(z.object({ label: z.string(), path: z.string(), repo: z.string().optional() })),
  accounts: z.record(z.string(), z.array(accountSchema)),
  providers: z.array(providerInfoSchema),
  providerLabels: z.record(z.string(), z.string()).optional(),
  installable: z.array(installableProviderSchema).optional(),
  installing: z.array(z.string()).optional(),
  ownAgents: z.array(ownAgentSchema).optional(),
  memory: memoryStatusSchema.optional(),
  toolkit: toolkitStatusSchema.optional(),
  toolkitPlugins: z.literal(true).optional(),
  connections: z.literal(true).optional(),
  hubConnections: z.literal(true).optional(),
  connectionKinds: z.array(z.string()).optional(),
})

export const PLUGIN_DASHBOARD_BUTTONS_MAX = 8

const pluginButtonSchema = z.object({
  plugin: z.string().regex(PLUGIN_NAME),
  id: z.string().min(1).max(64),
  label: labelRefSchema,
  action: actionSchema,
})

export type PluginDashboardButton = z.infer<typeof pluginButtonSchema>

function withinPerPluginCap(buttons: PluginDashboardButton[]): boolean {
  const counts = new Map<string, number>()
  for (const button of buttons) counts.set(button.plugin, (counts.get(button.plugin) ?? 0) + 1)
  return [...counts.values()].every((count) => count <= PLUGIN_DASHBOARD_BUTTONS_MAX)
}

const quotaSchema = z.object({ level: z.enum(['ok', 'warn', 'critical']), max: z.number() })

export const memoryPanelSchema = z.object({
  saved: memorySettingsSchema.nullable(),
  defaults: memorySettingsSchema,
  prompt: z.boolean(),
  hubGit: z.boolean(),
  hubCopy: z.boolean(),
  hubRetired: z.boolean(),
})

export type MemoryPanel = z.infer<typeof memoryPanelSchema>

export const toolkitCheckSchema = z.object({
  state: z.enum(['checking', 'ok', 'refused', 'wrong', 'unreachable']),
  at: z.number(),
  tools: z.number().optional(),
  status: z.number().optional(),
  hint: z.literal('bearer').optional(),
})

export type ToolkitCheck = z.infer<typeof toolkitCheckSchema>

export const toolkitPanelSchema = z.object({
  entries: z.array(z.object({ entry: toolkitEntrySchema, set: z.array(z.string()), check: toolkitCheckSchema.optional() })),
  proxyBase: z.string().optional(),
  issued: z.array(z.string()),
  plugins: toolkitPluginPanelSchema.optional(),
})

export type ToolkitPanel = z.infer<typeof toolkitPanelSchema>

export const connectionPanelSchema = hubConnectionSchema.extend({ kind: z.string(), off: z.array(z.string()), checks: connectionChecksSchema.optional() })

export type ConnectionPanel = z.infer<typeof connectionPanelSchema>

export const guardPanelSchema = z.object({ ready: z.boolean() })

export type GuardPanel = z.infer<typeof guardPanelSchema>

export const chatPanelSchema = z.object({
  connections: z.array(z.object({ id: z.string(), label: z.string(), kind: z.string(), models: z.array(connectionModelSchema), error: z.string().optional() })),
  conversations: z.array(z.object({ conversationId: ulidSchema, connectionId: z.string(), model: z.string(), answering: z.boolean() })),
})

export type ChatPanel = z.infer<typeof chatPanelSchema>

export const dashboardStateSchema = z.object({
  mode: modeSchema,
  mirror: mirrorLevelSchema,
  sync: z.boolean().optional(),
  sessions: z.array(sessionEntrySchema),
  machines: z.array(machineEntrySchema),
  quota: z.record(z.string(), quotaSchema),
  alarms: z.array(alarmEntrySchema).default([]),
  alarmSettings: z.object({ defaults: alarmLimitsSchema, effective: alarmLimitsSchema }).optional(),
  jobs: z.array(jobEntrySchema).default([]),
  memory: memoryPanelSchema.optional(),
  toolkit: toolkitPanelSchema.optional(),
  connections: z.array(connectionPanelSchema).optional(),
  guard: guardPanelSchema.optional(),
  chat: chatPanelSchema.optional(),
  plugins: z.array(pluginButtonSchema).refine(withinPerPluginCap, { error: 'too many buttons for one plugin' }).default([]),
})

export type DashboardState = z.infer<typeof dashboardStateSchema>
