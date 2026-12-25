import { z } from 'zod'
import { MEMORY_BLOCKERS_MAX, MEMORY_ENTRY_MAX, MEMORY_LIST_MAX, MEMORY_PATH_MAX, MEMORY_UNREACHABLE_TEXT_MAX, MEMORY_URL_MAX } from './limits'

export const memoryGitUrlSchema = z
  .string()
  .min(1)
  .max(MEMORY_URL_MAX)
  .refine((url) => !/\s/.test(url), { error: 'a git url has no whitespace' })
  .refine((url) => !url.startsWith('-'), { error: 'a git url does not start with a dash' })

export const memorySourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('off') }),
  z.object({ kind: z.literal('hub') }),
  z.object({ kind: z.literal('git'), url: memoryGitUrlSchema }),
])

export type MemorySource = z.infer<typeof memorySourceSchema>

export const rolloverSettingsSchema = z.object({
  on: z.boolean(),
  thresholdTokens: z.number().int().positive(),
  subagentThresholdTokens: z.number().int().positive(),
  helloTimeoutMs: z.number().int().positive(),
})

export type RolloverSettings = z.infer<typeof rolloverSettingsSchema>

export const memorySettingsSchema = z.object({
  rollover: rolloverSettingsSchema,
  source: memorySourceSchema,
  rules: z.boolean(),
  jobs: z.boolean().default(true),
  skills: z.boolean().default(true),
})

export type MemorySettings = z.infer<typeof memorySettingsSchema>

export const MEMORY_DEFAULTS: MemorySettings = {
  rollover: { on: true, thresholdTokens: 200_000, subagentThresholdTokens: 300_000, helloTimeoutMs: 90_000 },
  source: { kind: 'hub' },
  rules: true,
  jobs: true,
  skills: true,
}

export const MEMORY_STATES = ['off', 'joining', 'synced', 'conflict', 'unreachable', 'blocked', 'error'] as const

export type MemoryState = (typeof MEMORY_STATES)[number]

export const MEMORY_REASONS = [
  'other_remote',
  'unrelated_history',
  'not_a_folder',
  'git_missing',
  'push_failed',
  'foreign_staged',
  'unshared_history',
  'unshared_files',
  'path_clash',
  'sync_stalled',
] as const

export const MEMORY_UNREACHABLE_KINDS = ['no_ssh_key', 'host_key', 'not_found', 'no_host', 'auth_failed', 'timeout', 'other'] as const

export const memoryUnreachableSchema = z.object({
  kind: z.enum(MEMORY_UNREACHABLE_KINDS),
  user: z.string().max(MEMORY_UNREACHABLE_TEXT_MAX),
  detail: z.string().max(MEMORY_UNREACHABLE_TEXT_MAX).optional(),
})

export type MemoryUnreachable = z.infer<typeof memoryUnreachableSchema>

export const memoryBlockerSchema = z.object({
  provider: z.enum(['claude', 'gemini', 'codex']),
  accountId: z.string().min(1).max(64),
  entry: z.string().min(1).max(MEMORY_ENTRY_MAX),
  kind: z.enum(['file', 'dir', 'link']),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  target: z.string().max(MEMORY_PATH_MAX).optional(),
})

export type MemoryBlocker = z.infer<typeof memoryBlockerSchema>

export const skillBlockerSchema = memoryBlockerSchema.extend({ provider: z.literal('agents') })

export type SkillBlocker = z.infer<typeof skillBlockerSchema>

const pathList = z.array(z.string()).max(MEMORY_LIST_MAX).default([])

export const memoryStatusSchema = z.object({
  state: z.enum(MEMORY_STATES),
  folder: z.string().max(MEMORY_PATH_MAX),
  reason: z.enum(MEMORY_REASONS).optional(),
  remote: z.string().max(MEMORY_URL_MAX).optional(),
  access: z.boolean().optional(),
  unreachable: memoryUnreachableSchema.optional(),
  syncedAt: z.number().int().nonnegative().optional(),
  conflictPaths: pathList,
  secretPaths: pathList,
  missingShared: pathList,
  blockedPaths: pathList,
  blockers: z.array(memoryBlockerSchema).max(MEMORY_BLOCKERS_MAX).default([]),
  skillBlockers: z.array(skillBlockerSchema).max(MEMORY_BLOCKERS_MAX).default([]),
})

export type MemoryStatus = z.infer<typeof memoryStatusSchema>

export const memorySettingsMessageSchema = z.object({ type: z.literal('memorySettings'), settings: memorySettingsSchema.nullable() })

export const memoryStatusMessageSchema = z.object({ type: z.literal('memoryStatus'), status: memoryStatusSchema })
