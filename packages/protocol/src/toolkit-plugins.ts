import { z } from 'zod'
import {
  PLUGIN_COMMIT_MAX,
  PLUGIN_IGNORED_MAX,
  PLUGIN_MARKET_MAX,
  PLUGIN_NAME_MAX,
  PLUGIN_PART_NAME_MAX,
  PLUGIN_PARTS_MAX,
  PLUGIN_TEXT_MAX,
  TOOLKIT_LIST_MAX,
  TOOLKIT_NAME_MAX,
  TOOLKIT_NAMES_MAX,
  TOOLKIT_URL_MAX,
} from './limits'
import { toolkitImportedSchema } from './toolkit'
import { PLUGIN_PART_NAME } from './toolkit-names'

export const TOOLKIT_PLUGIN_PARTS = ['skill', 'command', 'agent'] as const
export const TOOLKIT_PLUGIN_STATES = ['new', 'same', 'update', 'changed', 'clash', 'unsupported'] as const
export const TOOLKIT_PLUGIN_REASONS = ['needs_folder', 'link', 'too_large', 'name', 'variable', 'transport', 'invalid'] as const

const relative = z
  .string()
  .max(TOOLKIT_URL_MAX)
  .refine((path) => !path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..'), { error: 'path leaves the repository' })
const ref = z
  .string()
  .max(PLUGIN_NAME_MAX)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/@+-]*$/)
const url = z.url({ protocol: /^https$/ }).max(TOOLKIT_URL_MAX)

export const toolkitPluginSourceSchema = z.object({ url, ref: ref.optional(), plugin: z.string().min(1).max(PLUGIN_NAME_MAX).optional() })

export type ToolkitPluginSource = z.infer<typeof toolkitPluginSourceSchema>

const partName = z.string().min(1).max(PLUGIN_PART_NAME_MAX).regex(PLUGIN_PART_NAME)

export const toolkitPluginPartRefSchema = z.object({ kind: z.enum(TOOLKIT_PLUGIN_PARTS), name: partName })

export type ToolkitPluginPartRef = z.infer<typeof toolkitPluginPartRefSchema>

export const toolkitPluginOwnedSchema = toolkitPluginPartRefSchema.extend({ sha256: z.string().regex(/^[0-9a-f]{64}$/) })

export type ToolkitPluginOwned = z.infer<typeof toolkitPluginOwnedSchema>

export const toolkitPluginOriginSchema = z.object({
  url,
  commit: z
    .string()
    .max(PLUGIN_COMMIT_MAX)
    .regex(/^[0-9a-f]{40,64}$/),
})

export type ToolkitPluginOrigin = z.infer<typeof toolkitPluginOriginSchema>

const verdict = { state: z.enum(TOOLKIT_PLUGIN_STATES), reason: z.enum(TOOLKIT_PLUGIN_REASONS).optional() }

export const toolkitPluginPartSchema = z.object({
  kind: z.enum(TOOLKIT_PLUGIN_PARTS),
  name: z.string().min(1).max(PLUGIN_PART_NAME_MAX),
  path: relative,
  description: z.string().max(PLUGIN_TEXT_MAX).optional(),
  ...verdict,
})

export type ToolkitPluginPart = z.infer<typeof toolkitPluginPartSchema>

export const toolkitPluginServerSchema = z.object({
  name: z.string().min(1).max(TOOLKIT_NAME_MAX),
  entry: toolkitImportedSchema.optional(),
  unset: z.array(z.string().max(TOOLKIT_NAME_MAX)).max(TOOLKIT_NAMES_MAX),
  reason: z.enum(TOOLKIT_PLUGIN_REASONS).optional(),
})

export type ToolkitPluginServer = z.infer<typeof toolkitPluginServerSchema>

export const toolkitPluginSchema = z.object({
  name: z.string().min(1).max(PLUGIN_NAME_MAX),
  version: z.string().max(PLUGIN_NAME_MAX).optional(),
  description: z.string().max(PLUGIN_TEXT_MAX).optional(),
  origin: toolkitPluginOriginSchema,
  parts: z.array(toolkitPluginPartSchema).max(PLUGIN_PARTS_MAX),
  servers: z.array(toolkitPluginServerSchema).max(TOOLKIT_LIST_MAX),
  ignored: z.array(z.string().max(PLUGIN_NAME_MAX)).max(PLUGIN_IGNORED_MAX),
})

export type ToolkitPlugin = z.infer<typeof toolkitPluginSchema>

export const toolkitMarketSchema = z.object({
  name: z.string().max(PLUGIN_NAME_MAX),
  plugins: z
    .array(z.object({ name: z.string().min(1).max(PLUGIN_NAME_MAX), description: z.string().max(PLUGIN_TEXT_MAX), supported: z.boolean() }))
    .max(PLUGIN_MARKET_MAX),
})

export type ToolkitMarket = z.infer<typeof toolkitMarketSchema>

const owned = z.array(toolkitPluginOwnedSchema).max(PLUGIN_PARTS_MAX)

export const toolkitPluginReadSchema = z.object({ source: toolkitPluginSourceSchema, owned })

export const toolkitPluginReadResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('market'), market: toolkitMarketSchema }),
  z.object({ kind: z.literal('plugin'), plugin: toolkitPluginSchema }),
])

export type ToolkitPluginReadResult = z.infer<typeof toolkitPluginReadResultSchema>

export const toolkitPluginApplySchema = z
  .object({
    origin: toolkitPluginOriginSchema.optional(),
    parts: z.array(toolkitPluginPartRefSchema.extend({ path: relative })).max(PLUGIN_PARTS_MAX),
    owned,
  })
  .refine((args) => args.origin !== undefined || args.parts.length === 0, { error: 'parts need an origin' })

export const toolkitPluginApplyResultSchema = z.object({ parts: owned, kept: z.array(toolkitPluginPartRefSchema).max(PLUGIN_PARTS_MAX) })
