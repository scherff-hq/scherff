import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { COMMAND_TIMEOUTS_MS, CONNECTION_KINDS, MACHINE_ID, connectionContextSchema, machineFavoriteSchema, type MachineFavorite } from '@scherff/protocol'
import { z } from 'zod'
import { errorText } from '../util/exec'
import { writeFileAtomic } from '../util/fs'

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i

export function secureHubUrl(url: string): boolean {
  if (!/^wss?:\/\/\S+$/.test(url)) return false
  if (url.startsWith('wss://')) return true
  try {
    return LOOPBACK.test(new URL(url).hostname)
  } catch {
    return false
  }
}

const absolute = z.string().refine(isAbsolute, 'must be absolute')

export const subagentsConfigSchema = z.object({
  maxListed: z.number().int().positive().default(8),
  tailBytes: z.number().int().positive().default(65_536),
})

export const rolloverConfigSchema = z.object({
  thresholdTokens: z.number().positive(),
  subagentThresholdTokens: z.number().positive().optional(),
  helloTimeoutMs: z.number().positive(),
})

const patternString = z
  .string()
  .min(1)
  .refine(
    (value) => {
      try {
        new RegExp(value)
        return true
      } catch {
        return false
      }
    },
    { error: 'must be a valid regular expression' },
  )

const emailPatternString = patternString.refine((value) => new RegExp(`${value}|`).exec('')?.length === 2, {
  error: 'must have exactly one capturing group',
})

export const loginAnswerSchema = z.object({
  pattern: patternString,
  keys: z.array(z.string().min(1)).min(1).max(8),
})

export const providerLoginSchema = z
  .object({
    cmd: z.array(z.string().min(1)).min(1),
    env: z.record(z.string(), z.string()),
    urlPattern: patternString,
    codePrompt: patternString.optional(),
    userCodePattern: patternString.optional(),
    successPattern: patternString,
    failPattern: patternString,
    emailPattern: emailPatternString.optional(),
    answers: z.array(loginAnswerSchema).max(8).default([]),
    firstScreenTimeoutMs: z.number().int().positive().max(600_000).default(30_000),
    timeoutMs: z.number().int().positive().default(300_000),
  })
  .refine((login) => (login.codePrompt === undefined) !== (login.userCodePattern === undefined), {
    path: ['codePrompt'],
    error: 'exactly one of codePrompt and userCodePattern is required',
  })

export const providerUsageSchema = z.object({
  cmd: z.array(z.string().min(1)).min(1),
  format: z.enum(['antigravity', 'codex']),
  timeoutMs: z.number().int().positive().max(120_000).default(20_000),
})

export const providerModelsSchema = z.object({
  cmd: z.array(z.string().min(1)).min(1),
  timeoutMs: z.number().int().positive().max(120_000).default(30_000),
})

const relPath = z
  .string()
  .min(1)
  .refine((path) => !path.startsWith('/') && !path.split('/').includes('..') && !path.endsWith('/'), { error: 'path must be relative without ..' })

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export const providerAccountsConfigSchema = z
  .object({
    isolation: z.literal('home'),
    private: z.array(relPath).default([]),
    shared: z.array(relPath).default([]),
    envFrom: z.record(z.string().regex(ENV_NAME), z.array(z.string().min(1)).min(1)).default({}),
    envFromBestEffort: z.record(z.string().regex(ENV_NAME), z.array(z.string().min(1)).min(1)).default({}),
    keychainTimeoutMs: z.number().int().positive().max(60_000).default(10_000),
    envFromTimeoutMs: z.number().int().positive().max(60_000).default(10_000),
  })
  .refine((accounts) => accounts.shared.every((path) => accounts.private.some((root) => path.startsWith(`${root}/`))), {
    path: ['shared'],
    error: 'shared paths must be inside a private path',
  })

const PROVIDER_ID = /^[a-z0-9][a-z0-9_-]*$/

export const providerConfigSchema = z.object({
  id: z.string().regex(PROVIDER_ID),
  label: z.string().min(1),
  cmd: z.array(z.string().min(1)).min(1),
  env: z.record(z.string(), z.string()).optional(),
  loginCommand: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  approvalMode: z
    .string()
    .min(1)
    .refine((mode) => mode !== 'yolo', { error: 'yolo is not allowed: every tool call must ask' })
    .default('default'),
  resume: z.boolean().default(false),
  maxSessions: z.number().int().positive().nullable().optional(),
  initTimeoutMs: z.number().int().positive().default(30_000),
  promptTimeoutMs: z.number().int().positive().nullable().optional(),
  login: providerLoginSchema.optional(),
  usage: providerUsageSchema.optional(),
  models: providerModelsSchema.optional(),
  accounts: providerAccountsConfigSchema.optional(),
})

const OPEN_COMMAND_LIMIT_MS = Math.min(COMMAND_TIMEOUTS_MS.launch, COMMAND_TIMEOUTS_MS.resume)

export const acpConfigSchema = z
  .object({
    flushMs: z.number().int().positive().default(1500),
    killMs: z.number().int().positive().default(5000),
    drainMs: z.number().int().positive().default(250),
    maxLineLength: z.number().int().positive().default(8_388_608),
    openDeadlineMs: z.number().int().positive().default(45_000),
    keepDays: z.number().int().positive().nullable().default(60),
  })
  .refine((acp) => acp.openDeadlineMs < OPEN_COMMAND_LIMIT_MS, {
    path: ['openDeadlineMs'],
    error: 'openDeadlineMs must stay below the hub launch and resume command timeouts',
  })

export const jobsConfigSchema = z.object({
  pollSeconds: z.number().int().positive().default(5),
  reportSeconds: z.number().int().positive().default(15),
  silenceMinutes: z.number().int().positive().default(30),
  readChunkBytes: z.number().int().positive().default(65_536),
  readBudgetBytes: z.number().int().positive().default(8_388_608),
  keepHours: z.number().int().positive().default(72),
  maxLineChars: z.number().int().positive().default(2048),
  scanBudgetMs: z.number().int().positive().default(1000),
  scanGraceMs: z.number().int().positive().default(500),
  maxRunning: z.number().int().positive().default(50),
})

export const DEFAULT_PRICES_URL = 'https://models.dev/api.json'

export const pricesConfigSchema = z.object({
  url: z
    .string()
    .refine((value) => value.startsWith('https://'), 'must be https://')
    .nullable()
    .default(DEFAULT_PRICES_URL),
  refreshHours: z.number().positive().default(24),
})

export const pluginEntrySchema = z.object({
  module: z.string().min(1),
  options: z.record(z.string(), z.unknown()).optional(),
})

export type PluginEntry = z.infer<typeof pluginEntrySchema>

export const RESERVED_PROVIDER_IDS: readonly string[] = ['claude']

export const accountEntrySchema = z.object({
  id: z.string().min(1),
  email: z.string().optional(),
  provider: z.string().regex(PROVIDER_ID).optional(),
  label: z.string().optional(),
  api: z
    .object({ kind: z.enum(CONNECTION_KINDS), hub: z.object({ base: z.string().min(1) }).optional(), context: connectionContextSchema.optional() })
    .optional(),
})

export type ProviderConfig = z.infer<typeof providerConfigSchema>
export type ProviderUsage = z.infer<typeof providerUsageSchema>
export type ProviderLogin = z.infer<typeof providerLoginSchema>

export type AccountEntry = z.infer<typeof accountEntrySchema>

export const agentConfigSchema = z.object({
  hubUrl: z.string().refine(secureHubUrl, 'must be wss:// (ws:// only for a loopback hub)'),
  machineId: z.string().regex(MACHINE_ID),
  token: z.string().min(1),
  name: z.string().min(1),
  favorites: z.array(machineFavoriteSchema).default([]),
  reposDir: absolute.optional(),
  keepAwake: z.boolean().optional(),
  subagents: subagentsConfigSchema.optional(),
  rollover: rolloverConfigSchema.optional(),
  sessionPath: z.string().optional(),
  contextLimit: z.number().int().positive().optional(),
  trustedDirs: z.array(absolute.min(1)).optional(),
  accounts: z.array(accountEntrySchema).default([]),
  locale: z.enum(['en', 'tr']).optional(),
  tmuxPrefix: z.string().min(1).default('scherff-'),
  alarmReplyTimeoutSeconds: z.number().int().positive().default(30),
  plugins: z.array(pluginEntrySchema).default([]),
  providers: z
    .array(providerConfigSchema)
    .default([])
    .superRefine((providers, ctx) => {
      const seen = new Set<string>()
      for (const [index, provider] of providers.entries()) {
        if (RESERVED_PROVIDER_IDS.includes(provider.id)) {
          ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `${provider.id} is reserved` })
        } else if (seen.has(provider.id)) {
          ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `provider ids must be unique: ${provider.id}` })
        }
        seen.add(provider.id)
      }
    }),
  jobs: jobsConfigSchema.prefault({}),
  prices: pricesConfigSchema.prefault({}),
  acp: acpConfigSchema.default({ flushMs: 1500, killMs: 5000, drainMs: 250, maxLineLength: 8_388_608, openDeadlineMs: 45_000, keepDays: 60 }),
})

export type AgentConfig = z.infer<typeof agentConfigSchema>

export function loadAgentConfig(home: string): AgentConfig {
  const file = join(home, 'agent.json')
  if (!existsSync(file)) throw new Error(`agent config missing: ${file}`)
  const mode = statSync(file).mode & 0o777
  if (mode & 0o077) {
    throw new Error(`agent config ${file} is accessible by other users (mode ${mode.toString(8)}); run chmod 600 ${file}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`invalid agent config ${file}: ${errorText(e)}`, { cause: e })
  }
  const parsed = agentConfigSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '-'} ${i.message}`).join('; ')
    throw new Error(`invalid agent config ${file}: ${issues}`)
  }
  return parsed.data
}

export function saveAgentFavorites(home: string, favorites: MachineFavorite[]): void {
  const file = realpathSync(join(home, 'agent.json'))
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  writeFileAtomic(file, JSON.stringify({ ...raw, favorites }, null, 2) + '\n', 0o600)
}
