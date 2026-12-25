import { randomBytes } from 'node:crypto'
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ConnectionKind } from '@scherff/protocol'
import { accountEntrySchema, loadAgentConfig, type AccountEntry } from '../config/agent-config'
import { scherffHome } from '../config/home'
import { findBinary } from '../providers/find-binary'
import { writeFileAtomic } from '../util/fs'
import type { Exec } from '../util/exec'
import { DEFAULT_ACCOUNT_ID } from './default-account'

export interface Account {
  id: string
  email?: string
  dir?: string
  isDefault: boolean
  loggedIn?: false
  label?: string
  api?: { kind: ConnectionKind; hub?: { base: string }; context?: number }
}

export interface ModelChoice {
  id: string
  effort?: string
  context?: number
  output?: number
}

export interface AuthStatus {
  loggedIn: boolean
  email?: string
  subscriptionType?: string
}

export interface AccountPaths {
  home?: string | undefined
  scherffHome?: string | undefined
}

const SHARED_FOLDERS = ['skills', 'agents', 'commands', 'plugins', 'projects']

export const SHARED_ENTRIES = ['settings.json', 'CLAUDE.md', ...SHARED_FOLDERS]

const API_KEY_TAIL = 20
const CONNECTION_OUTPUT_TOKENS = 32_000
const CONNECTION_TIMEOUT_MS = 600_000
const CONNECTION_CANCELLED_ENV = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_PROFILE',
  'ANTHROPIC_FEDERATION_RULE_ID',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_BETAS',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'CLAUDE_CODE_EXTRA_BODY',
]

export const AUTH_LOGOUT_TIMEOUT_MS = 30_000
export const AUTH_STATUS_TIMEOUT_MS = 15_000

export function accountDir(id: string, home: string = scherffHome()): string {
  return join(home, 'accounts', id)
}

export function newAccountId(): string {
  return randomBytes(4).toString('hex')
}

export function listAccounts(paths: AccountPaths = {}): Account[] {
  const home = paths.scherffHome ?? scherffHome()
  const configured = loadAgentConfig(home)
    .accounts.filter((entry) => (entry.provider === undefined || entry.provider === 'claude') && entry.id !== DEFAULT_ACCOUNT_ID)
    .map((entry): Account => {
      const account: Account = { id: entry.id, dir: accountDir(entry.id, home), isDefault: false }
      if (entry.email !== undefined) account.email = entry.email
      if (entry.label !== undefined) account.label = entry.label
      if (entry.api !== undefined) {
        const { kind, hub, context } = entry.api
        account.api = { kind, ...(hub === undefined ? {} : { hub: { base: hub.base } }), ...(context === undefined ? {} : { context }) }
        if (account.dir !== undefined && readApiKey(account.dir) === undefined) account.loggedIn = false
      }
      return account
    })
  return [{ id: DEFAULT_ACCOUNT_ID, isDefault: true }, ...configured]
}

function ensureLink(link: string, target: string): void {
  let stat
  try {
    stat = lstatSync(link)
  } catch {
    symlinkSync(target, link)
    return
  }
  if (!stat.isSymbolicLink() || readlinkSync(link) === target) return
  unlinkSync(link)
  symlinkSync(target, link)
}

export function provisionAccountDir(id: string, paths: AccountPaths = {}): string {
  const dir = accountDir(id, paths.scherffHome ?? scherffHome())
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const shared = join(paths.home ?? homedir(), '.claude')
  for (const name of SHARED_FOLDERS) mkdirSync(join(shared, name), { recursive: true, mode: 0o700 })
  for (const name of SHARED_ENTRIES) ensureLink(join(dir, name), join(shared, name))
  return dir
}

export function accountEnv(account: Account): Record<string, string | undefined> {
  if (account.isDefault || !account.dir) return { CLAUDE_CONFIG_DIR: undefined }
  if (account.api?.hub !== undefined) {
    return {
      CLAUDE_CONFIG_DIR: account.dir,
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_BASE_URL: `${account.api.hub.base}/${account.id}`,
      ANTHROPIC_AUTH_TOKEN: undefined,
    }
  }
  if (account.api !== undefined) return { CLAUDE_CONFIG_DIR: account.dir, ANTHROPIC_API_KEY: undefined, ANTHROPIC_BASE_URL: undefined }
  return { CLAUDE_CONFIG_DIR: account.dir }
}

export function isTranslatedConnection(account: Account): boolean {
  return account.api?.hub !== undefined && account.api.kind !== 'anthropic'
}

export function connectionEnv(account: Account, model: ModelChoice): Record<string, string | undefined> {
  if (!isTranslatedConnection(account)) return {}
  const { id, context, output } = model
  const limits = [CONNECTION_OUTPUT_TOKENS, output, context === undefined ? undefined : Math.floor(context / 4)]
  return {
    ...Object.fromEntries(CONNECTION_CANCELLED_ENV.map((key) => [key, undefined])),
    ANTHROPIC_MODEL: id,
    ANTHROPIC_DEFAULT_OPUS_MODEL: id,
    ANTHROPIC_DEFAULT_SONNET_MODEL: id,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: id,
    ANTHROPIC_DEFAULT_FABLE_MODEL: id,
    CLAUDE_CODE_MAX_CONTEXT_TOKENS: context === undefined ? undefined : String(context),
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(Math.min(...limits.filter((limit) => limit !== undefined))),
    CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
    API_TIMEOUT_MS: String(CONNECTION_TIMEOUT_MS),
  }
}

export function withEnv(base: Record<string, string | undefined>, overrides: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) Reflect.deleteProperty(env, key)
    else env[key] = value
  }
  return env
}

function authEnv(account: Account): Record<string, string | undefined> {
  return withEnv(process.env, { ...accountEnv(account), SCHERFF_TAG: undefined })
}

function parseStatus(out: string, code: number): AuthStatus {
  let parsed: unknown
  try {
    parsed = JSON.parse(out)
  } catch {
    return { loggedIn: false }
  }
  const raw = parsed as { loggedIn?: unknown; email?: unknown; subscriptionType?: unknown } | null
  if (code !== 0 || raw?.loggedIn !== true) return { loggedIn: false }
  const status: AuthStatus = { loggedIn: true }
  if (typeof raw.email === 'string') status.email = raw.email
  if (typeof raw.subscriptionType === 'string') status.subscriptionType = raw.subscriptionType
  return status
}

export async function authStatus(account: Account, exec: Exec, bin = 'claude', onTimeout?: (message: string) => void): Promise<AuthStatus> {
  try {
    const result = await exec([bin, 'auth', 'status', '--json'], { env: authEnv(account), timeoutMs: AUTH_STATUS_TIMEOUT_MS, discardStderr: true })
    if (result.timedOut === true) onTimeout?.(`claude auth status did not answer within ${String(AUTH_STATUS_TIMEOUT_MS)} ms`)
    return parseStatus(result.out, result.code)
  } catch {
    return { loggedIn: false }
  }
}

export async function authLogout(account: Account, exec: Exec, bin = 'claude'): Promise<void> {
  if (account.isDefault || !account.dir) throw new Error('refusing to log out the default account')
  const result = await exec([bin, 'auth', 'logout'], { env: authEnv(account), timeoutMs: AUTH_LOGOUT_TIMEOUT_MS, discardStderr: true })
  if (result.code !== 0) throw new Error(`claude auth logout exited ${String(result.code)} for account ${account.id}`)
}

export function realClaudeBin(home: string = scherffHome()): string {
  const path = readFileSync(join(home, 'claude-path'), 'utf8').trim()
  accessSync(path, constants.X_OK)
  return path
}

export function claudeBin(home: string = scherffHome(), userHome: string = homedir()): string {
  try {
    return realClaudeBin(home)
  } catch {
    return findBinary('claude', { userHome, envPath: '' }) ?? 'claude'
  }
}

export function updateAccounts(home: string, update: (list: AccountEntry[]) => AccountEntry[]): void {
  const file = join(home, 'agent.json')
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  const current = Array.isArray(raw.accounts) ? raw.accounts.filter((a): a is AccountEntry => accountEntrySchema.safeParse(a).success) : []
  raw.accounts = update(current)
  writeFileAtomic(file, JSON.stringify(raw, null, 2) + '\n', statSync(file).mode & 0o777)
}

function readTheme(file: string): string | undefined {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { theme?: unknown } | null
    return typeof raw?.theme === 'string' ? raw.theme : undefined
  } catch {
    return undefined
  }
}

export function markOnboarded(dir: string, userHome: string = homedir()): void {
  const file = join(dir, '.claude.json')
  const own = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) as Record<string, unknown>
  if (own.hasCompletedOnboarding === true) return
  const next: Record<string, unknown> = { ...own, hasCompletedOnboarding: true }
  const theme = readTheme(join(userHome, '.claude.json'))
  if (theme !== undefined && next.theme === undefined) next.theme = theme
  const tmp = `${file}.scherff-tmp-${String(process.pid)}`
  writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
  renameSync(tmp, file)
}

export function readApiKey(dir: string): string | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8')) as { primaryApiKey?: unknown } | null
    return typeof raw?.primaryApiKey === 'string' && raw.primaryApiKey !== '' ? raw.primaryApiKey : undefined
  } catch {
    return undefined
  }
}

export function writeApiKey(dir: string, key: string): void {
  const file = join(dir, '.claude.json')
  const own = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) as Record<string, unknown>
  const next = {
    ...own,
    hasCompletedOnboarding: true,
    primaryApiKey: key,
    customApiKeyResponses: { approved: [key.slice(-API_KEY_TAIL)], rejected: [] },
  }
  const tmp = `${file}.scherff-tmp-${String(process.pid)}`
  writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
  renameSync(tmp, file)
}
