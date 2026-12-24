import { termViewSchema, pastSessionSchema } from '@scherff/protocol'
import {
  coreEventSchema,
  conversationSchema,
  dashboardStateSchema,
  intentResultSchema,
  intentSchema,
  messageSchema,
  noticeCodeSchema,
  noticeParamsSchema,
  terminalInputSchema,
  ulidSchema,
} from '@scherff/sdk'
import type { IntentResult } from '@scherff/sdk'
import { z } from 'zod'

export type { AlarmEntry, AlarmLimits, AlarmLimitsPatch, CoreEvent, DashboardState, IntentResult, JobEntry } from '@scherff/sdk'
export type { PastSession } from '@scherff/protocol'

import { CLIENT_KEY_MAX, beatFrameSchema, devicesFrameSchema } from './devices'
import { dashboardFrameSchema } from './dashboard'
import { notificationFrameSchema, notificationSchema } from './notifications'

export * from './dashboard'
export * from './devices'
export * from './notifications'
export * from './push'
import {
  CAPTION_MAX,
  FOLDER_NAME_MAX,
  MESSAGES_DEFAULT_LIMIT,
  MESSAGES_MAX_LIMIT,
  SOCKET_CLOSE_UNAUTHORIZED,
  VOICE_MAX_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
} from './limits'

export {
  CAPTION_MAX,
  FOLDER_NAME_MAX,
  MESSAGES_DEFAULT_LIMIT,
  MESSAGES_MAX_LIMIT,
  SOCKET_CLOSE_UNAUTHORIZED,
  VOICE_MAX_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
}

const localeSchema = z.enum(['en', 'tr'])

export const apiErrorSchema = z.object({
  code: z.union([noticeCodeSchema, z.literal('bad_request')]),
  params: noticeParamsSchema.optional(),
})

export type ApiError = z.infer<typeof apiErrorSchema>

export const prefsSchema = z.object({
  liveOnly: z.boolean(),
  liveOnlyFolders: z.record(z.string(), z.boolean()),
  pinned: z.array(ulidSchema),
  locale: localeSchema.optional(),
  sidebarWidth: z.number().optional(),
  notificationsEnabled: z.boolean().optional(),
})

export type Prefs = z.infer<typeof prefsSchema>

export const folderSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  parentId: z.string().nullable(),
  muted: z.boolean().optional(),
  hidden: z.boolean().optional(),
  order: z.number().optional(),
  chainRoot: ulidSchema.optional(),
})

export type Folder = z.infer<typeof folderSchema>

export const placementSchema = z.object({
  conversationId: ulidSchema,
  folderId: z.string().min(1),
  order: z.number(),
})

export type Placement = z.infer<typeof placementSchema>

export const foldersStateSchema = z.object({ folders: z.array(folderSchema), placements: z.array(placementSchema) })

export type FoldersState = z.infer<typeof foldersStateSchema>

export const readStateSchema = z.array(z.object({ conversationId: ulidSchema, readUpTo: ulidSchema.optional(), unread: z.number().int().nonnegative() }))

export const bootSchema = z.object({
  locale: localeSchema,
  user: z.object({ locale: localeSchema.optional() }),
  conversations: z.array(conversationSchema),
  readState: readStateSchema,
  dashboard: dashboardStateSchema,
  prefs: prefsSchema,
  folders: z.array(folderSchema),
  placements: z.array(placementSchema),
  notifications: z.array(notificationSchema),
  lastMessages: z.array(messageSchema),
  seq: z.number().int().nonnegative(),
  quotaWaitMs: z.number().int().positive(),
  apiVersion: z.number().int().positive().optional(),
})

export type Boot = z.infer<typeof bootSchema>

export const messagesQuerySchema = z.object({
  conversation: ulidSchema,
  before: ulidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(MESSAGES_MAX_LIMIT).default(MESSAGES_DEFAULT_LIMIT),
})

export const messagesResponseSchema = z.object({ messages: z.array(messageSchema) })

const [userMessage, userEdit, invokeAction, perform, , sendFiles, readMark, readMarkMany] = intentSchema.options

export const intentRequestSchema = z.discriminatedUnion('type', [
  userMessage.extend({ clientKey: z.string().min(1).max(CLIENT_KEY_MAX).optional() }),
  userEdit,
  invokeAction,
  perform.extend({ folderId: z.string().min(1).optional() }),
  sendFiles.extend({
    caption: z
      .string()
      .transform((text) => text.slice(0, CAPTION_MAX))
      .optional(),
  }),
  readMark,
  readMarkMany,
])

export type IntentRequest = z.infer<typeof intentRequestSchema>

export const intentResponseSchema = intentResultSchema

export const pastSessionsQuerySchema = z.object({
  machine: z.string().min(1),
  cwd: z.string().min(1),
  provider: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MESSAGES_MAX_LIMIT).optional(),
})

export const pastSessionsResponseSchema = z.object({ sessions: z.array(pastSessionSchema) })

export const termOpenRequestSchema = z.object({ conversationId: ulidSchema })

export const termOpenedSchema = termViewSchema.extend({ streamId: ulidSchema })

export const termInputRequestSchema = z.object({ streamId: ulidSchema, input: terminalInputSchema })

export const termStreamRequestSchema = z.object({ streamId: ulidSchema })

export const prefsPatchSchema = prefsSchema.partial().extend({
  liveOnlyFolders: z.record(z.string(), z.boolean().nullable()).optional(),
  sidebarWidth: z.number().nullable().optional(),
})

export const folderCreateRequestSchema = z.object({ name: z.string().trim().min(1).max(FOLDER_NAME_MAX), parentId: z.string().min(1).nullable() })

export const folderUpdateRequestSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(FOLDER_NAME_MAX).optional(),
  parentId: z.string().min(1).nullable().optional(),
  muted: z.boolean().optional(),
  hidden: z.boolean().optional(),
  order: z.number().int().optional(),
})

export const folderRemoveRequestSchema = z.object({ id: z.string().min(1) })

const ARRANGE_MAX = 2000

export const folderArrangeRequestSchema = z.object({
  placements: z.array(z.object({ conversationId: ulidSchema, folderId: z.string().min(1).nullable(), order: z.number().int() })).max(ARRANGE_MAX),
  folders: z.array(z.object({ id: z.string().min(1), order: z.number().int(), parentId: z.string().min(1).nullable().optional() })).max(ARRANGE_MAX),
})

export const socketFrameSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('event'), event: coreEventSchema }),
  z.object({ kind: z.literal('events'), events: z.array(coreEventSchema) }),
  z.object({ kind: z.literal('prefs'), prefs: prefsSchema }),
  z.object({ kind: z.literal('folders'), folders: z.array(folderSchema), placements: z.array(placementSchema) }),
  dashboardFrameSchema,
  devicesFrameSchema,
  notificationFrameSchema,
  beatFrameSchema,
])

export type SocketFrame = z.infer<typeof socketFrameSchema>

export type TermOpened = z.infer<typeof termOpenedSchema>
export type TermOpenResult = TermOpened | Extract<IntentResult, { ok: false }>
export type TerminalInputBody = z.input<typeof terminalInputSchema>

export type PrefsPatch = z.infer<typeof prefsPatchSchema>
export type FolderCreateRequest = z.infer<typeof folderCreateRequestSchema>
export type FolderUpdateRequest = z.infer<typeof folderUpdateRequestSchema>
export type FolderRemoveRequest = z.infer<typeof folderRemoveRequestSchema>
export type FolderArrangeRequest = z.input<typeof folderArrangeRequestSchema>
export type MessagesResponse = z.infer<typeof messagesResponseSchema>
export type PastSessionsResponse = z.infer<typeof pastSessionsResponseSchema>

const voiceLanguageSchema = z.union([z.literal('auto'), z.string().regex(/^[a-z]{2}$/)])

export const voiceServerInputSchema = z.object({
  label: z.string().min(1).max(40),
  url: z.url({ protocol: /^https?$/ }),
  apiKey: z.string().max(200).optional(),
})

export const voiceServerViewSchema = z.object({
  id: z.string(),
  label: z.string(),
  url: z.string(),
  keyHint: z.string().nullable(),
})

export const voiceConfigViewSchema = z.object({
  servers: z.array(voiceServerViewSchema),
  language: voiceLanguageSchema,
  prompt: z.string().max(1000),
})

export const voiceConfigPatchSchema = z.object({
  language: voiceLanguageSchema.optional(),
  prompt: z.string().max(1000).optional(),
  order: z.array(z.string()).optional(),
})

export const voiceResultSchema = z.object({
  text: z.string(),
  server: z.string(),
  fallback: z.boolean(),
  ms: z.number(),
})

export const voiceStatusSchema = z.object({ enabled: z.boolean() })

export type VoiceServerInput = z.infer<typeof voiceServerInputSchema>
export type VoiceServerView = z.infer<typeof voiceServerViewSchema>
export type VoiceConfigView = z.infer<typeof voiceConfigViewSchema>
export type VoiceConfigPatch = z.infer<typeof voiceConfigPatchSchema>
export type VoiceResult = z.infer<typeof voiceResultSchema>
export type VoiceStatus = z.infer<typeof voiceStatusSchema>
