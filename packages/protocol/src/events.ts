import { z } from 'zod'
import { MAX_PERMISSION_OPTIONS, PERMISSION_OPTION_NAME_MAX } from './limits'

export const hookEventSchema = z.looseObject({
  tag: z.string().min(1),
  hook_event_name: z.string(),
  source: z.string().optional(),
  session_id: z.string(),
  cwd: z.string(),
  transcript_path: z.string().optional(),
  model: z.string().optional(),
  prompt: z.string().optional(),
  tool_name: z.string().optional(),
  tool_input: z.unknown().optional(),
  pid: z.number().int().optional(),
  agent_id: z.string().optional(),
})

export type HookEvent = z.infer<typeof hookEventSchema>

export const PROMPT_TOO_LONG = 'Prompt is too long'

export const PERMISSION_OPTION_KINDS = ['allow_once', 'allow_always', 'reject_once', 'reject_always'] as const

export const permissionOptionSchema = z.object({
  optionId: z.string().min(1),
  name: z.string().min(1).max(PERMISSION_OPTION_NAME_MAX),
  kind: z.enum(PERMISSION_OPTION_KINDS),
})

export type PermissionOption = z.infer<typeof permissionOptionSchema>

export const permissionRequestSchema = z.object({
  type: z.literal('permission_request'),
  request_id: z.string(),
  tool_name: z.string(),
  description: z.string(),
  input_preview: z.string(),
  options: z.array(permissionOptionSchema).max(MAX_PERMISSION_OPTIONS).optional(),
})

export type PermissionRequest = z.infer<typeof permissionRequestSchema>

export const mirrorEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({ kind: z.literal('thought'), text: z.string() }),
  z.object({ kind: z.literal('prompt'), text: z.string(), images: z.number().int().positive().optional() }),
  z.object({ kind: z.literal('tool_call'), id: z.string(), tool: z.string(), summary: z.string() }),
  z.object({ kind: z.literal('tool_result'), id: z.string(), tool: z.string(), output: z.string(), isError: z.boolean() }),
  z.object({ kind: z.literal('limit'), id: z.string() }),
  z.object({ kind: z.literal('too_long'), id: z.string() }),
])

export type MirrorEvent = z.infer<typeof mirrorEventSchema>

export const recapSchema = z.object({
  prompt: z.string().optional(),
  reply: z.string().optional(),
  images: z.number().int().positive().optional(),
})

export type Recap = z.infer<typeof recapSchema>
