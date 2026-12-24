import {
  TOOLKIT_LIST_MAX,
  TOOLKIT_PLUGIN_REASONS,
  toolkitIdSchema,
  toolkitMarketSchema,
  toolkitPluginOwnedSchema,
  toolkitPluginSchema,
  toolkitPluginSourceSchema,
  PLUGIN_PARTS_MAX,
} from '@scherff/protocol'
import { z } from 'zod'

export const TOOLKIT_PLUGIN_SERVER_STATES = ['new', 'have', 'taken', 'unsupported'] as const

const serverSchema = z.object({
  name: z.string(),
  kind: z.enum(['remote', 'stdio']).optional(),
  target: z.string(),
  unset: z.array(z.string()),
  state: z.enum(TOOLKIT_PLUGIN_SERVER_STATES),
  reason: z.enum(TOOLKIT_PLUGIN_REASONS).optional(),
})

export type ToolkitPluginServerRow = z.infer<typeof serverSchema>

export const toolkitPluginDraftSchema = z.object({
  state: z.enum(['reading', 'ready', 'applying']),
  machineId: z.string(),
  source: toolkitPluginSourceSchema,
  id: toolkitIdSchema.optional(),
  files: z.enum(['ok', 'not_synced', 'not_shared']),
  market: toolkitMarketSchema.optional(),
  plugin: toolkitPluginSchema.extend({ servers: z.array(serverSchema) }).optional(),
})

export type ToolkitPluginDraft = z.infer<typeof toolkitPluginDraftSchema>

export const toolkitPluginRecordSchema = z.object({
  id: toolkitIdSchema,
  name: z.string(),
  version: z.string().optional(),
  source: toolkitPluginSourceSchema,
  commit: z.string(),
  parts: z.array(toolkitPluginOwnedSchema).max(PLUGIN_PARTS_MAX),
  servers: z.array(toolkitIdSchema).max(TOOLKIT_LIST_MAX),
})

export type ToolkitPluginRecord = z.infer<typeof toolkitPluginRecordSchema>

export const toolkitPluginPanelSchema = z.object({ installed: z.array(toolkitPluginRecordSchema), draft: toolkitPluginDraftSchema.optional() })

export type ToolkitPluginPanel = z.infer<typeof toolkitPluginPanelSchema>
