import { z } from 'zod'
import {
  HUB_CONNECTIONS_MAX,
  TOOLKIT_ACCOUNT_MAX,
  TOOLKIT_ARG_MAX,
  TOOLKIT_ARGS_MAX,
  TOOLKIT_COMMAND_MAX,
  TOOLKIT_CREDENTIAL_MAX,
  TOOLKIT_DETAIL_MAX,
  TOOLKIT_FOUND_MAX,
  TOOLKIT_ID_MAX,
  TOOLKIT_LIST_MAX,
  TOOLKIT_NAME_MAX,
  TOOLKIT_NAMES_MAX,
  TOOLKIT_PROVIDER_MAX,
  TOOLKIT_STATUS_MAX,
  TOOLKIT_URL_MAX,
  TOOLKIT_VALUE_MAX,
} from './limits'
import { hubConnectionSchema } from './connections'
import { TOOLKIT_ENV_NAME, TOOLKIT_HEADER_NAME, TOOLKIT_ID, TOOLKIT_NAME } from './toolkit-names'

export { PLUGIN_PART_NAME, TOOLKIT_ENV_NAME, TOOLKIT_HEADER_NAME, TOOLKIT_ID, TOOLKIT_NAME, toolkitIdFor } from './toolkit-names'

export const toolkitIdSchema = z.string().min(1).max(TOOLKIT_ID_MAX).regex(TOOLKIT_ID)
export const toolkitNameSchema = z.string().min(1).max(TOOLKIT_NAME_MAX).regex(TOOLKIT_NAME)
const headerName = z.string().min(1).max(TOOLKIT_NAME_MAX).regex(TOOLKIT_HEADER_NAME)
const envName = z.string().min(1).max(TOOLKIT_NAME_MAX).regex(TOOLKIT_ENV_NAME)
const headerNames = z.array(headerName).max(TOOLKIT_NAMES_MAX).default([])

export const toolkitRemoteSchema = z.object({
  id: toolkitIdSchema,
  name: toolkitNameSchema,
  kind: z.literal('remote'),
  upstreamUrl: z.url({ protocol: /^https?$/ }).max(TOOLKIT_URL_MAX),
  auth: z.enum(['header', 'oauth', 'none']),
  headerNames,
})

export const toolkitStdioSchema = z.object({
  id: toolkitIdSchema,
  name: toolkitNameSchema,
  kind: z.literal('stdio'),
  command: z.string().min(1).max(TOOLKIT_COMMAND_MAX),
  args: z.array(z.string().max(TOOLKIT_ARG_MAX)).max(TOOLKIT_ARGS_MAX).default([]),
  envNames: z.array(envName).max(TOOLKIT_NAMES_MAX).default([]),
  machines: z.union([z.literal('all'), z.array(z.string().min(1).max(TOOLKIT_ACCOUNT_MAX)).max(TOOLKIT_LIST_MAX)]).default('all'),
})

export const toolkitEntrySchema = z.discriminatedUnion('kind', [toolkitRemoteSchema, toolkitStdioSchema])

export type ToolkitRemote = z.infer<typeof toolkitRemoteSchema>
export type ToolkitStdio = z.infer<typeof toolkitStdioSchema>
export type ToolkitEntry = z.infer<typeof toolkitEntrySchema>

export const toolkitListSchema = z
  .array(toolkitEntrySchema)
  .max(TOOLKIT_LIST_MAX)
  .refine((list) => new Set(list.map((e) => e.id)).size === list.length && new Set(list.map((e) => e.name)).size === list.length, {
    error: 'ids and names are unique',
  })

export const toolkitSettingsSchema = z.object({
  list: toolkitListSchema,
  proxyBase: z.string().max(TOOLKIT_URL_MAX),
  credential: z.string().min(1).max(TOOLKIT_CREDENTIAL_MAX).optional(),
  connections: z
    .array(hubConnectionSchema)
    .max(HUB_CONNECTIONS_MAX)
    .refine((list) => new Set(list.map((c) => c.id)).size === list.length, { error: 'ids are unique' })
    .optional(),
  stdioEnv: z
    .record(
      toolkitIdSchema,
      z.record(envName, z.string().max(TOOLKIT_VALUE_MAX)).refine((env) => Object.keys(env).length <= TOOLKIT_NAMES_MAX, { error: 'too many variables' }),
    )
    .refine((all) => Object.keys(all).length <= TOOLKIT_LIST_MAX, { error: 'too many entries' })
    .optional(),
})

export type ToolkitSettings = z.infer<typeof toolkitSettingsSchema>

export const toolkitSettingsMessageSchema = z.object({ type: z.literal('toolkitSettings'), settings: toolkitSettingsSchema })

export const TOOLKIT_STATES = ['written', 'clash', 'changed', 'missing', 'error'] as const

export type ToolkitState = (typeof TOOLKIT_STATES)[number]

const provider = z.string().min(1).max(TOOLKIT_PROVIDER_MAX)
const accountId = z.string().min(1).max(TOOLKIT_ACCOUNT_MAX)

export const toolkitEntryStatusSchema = z.object({
  id: toolkitIdSchema,
  provider,
  accountId,
  state: z.enum(TOOLKIT_STATES),
  detail: z.string().max(TOOLKIT_DETAIL_MAX).optional(),
})

export type ToolkitEntryStatus = z.infer<typeof toolkitEntryStatusSchema>

export const toolkitFoundSchema = z.object({
  provider,
  accountId,
  name: z.string().min(1).max(TOOLKIT_NAME_MAX),
  kind: z.enum(['remote', 'stdio']),
  url: z.string().max(TOOLKIT_URL_MAX).optional(),
  command: z.string().max(TOOLKIT_COMMAND_MAX).optional(),
  headerNames: z.array(z.string().max(TOOLKIT_NAME_MAX)).max(TOOLKIT_NAMES_MAX).default([]),
})

export type ToolkitFound = z.infer<typeof toolkitFoundSchema>

export const toolkitStatusSchema = z.object({
  credential: z.boolean(),
  entries: z.array(toolkitEntryStatusSchema).max(TOOLKIT_STATUS_MAX),
  found: z.array(toolkitFoundSchema).max(TOOLKIT_FOUND_MAX).default([]),
})

export type ToolkitStatus = z.infer<typeof toolkitStatusSchema>

export const toolkitStatusMessageSchema = z.object({ type: z.literal('toolkitStatus'), status: toolkitStatusSchema })

export const toolkitTargetSchema = z.object({ provider, accountId, name: z.string().min(1).max(TOOLKIT_NAME_MAX) })

export type ToolkitTarget = z.infer<typeof toolkitTargetSchema>

const valueMap = z
  .record(z.string().min(1).max(TOOLKIT_NAME_MAX), z.string().max(TOOLKIT_VALUE_MAX))
  .refine((map) => Object.keys(map).length <= TOOLKIT_NAMES_MAX, { error: 'too many values' })

export const toolkitImportedSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('remote'), upstreamUrl: z.url({ protocol: /^https?$/ }).max(TOOLKIT_URL_MAX), headers: valueMap }),
  z.object({
    kind: z.literal('stdio'),
    command: z.string().min(1).max(TOOLKIT_COMMAND_MAX),
    args: z.array(z.string().max(TOOLKIT_ARG_MAX)).max(TOOLKIT_ARGS_MAX),
    env: valueMap,
  }),
])

export type ToolkitImported = z.infer<typeof toolkitImportedSchema>
