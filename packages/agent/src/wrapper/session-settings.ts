import { readFileSync } from 'node:fs'
import { t } from '../i18n/t'

export const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'Notification',
  'PostToolUse',
  'Stop',
  'StopFailure',
  'SessionEnd',
] as const

export const PRE_TOOL_USE_TIMEOUT_S = 600

export interface SessionWiring {
  bun: string
  hookPath: string
  hookToken: string
  bridgePath: string
}

interface HookCommand {
  type: 'command'
  command: string
  timeout?: number
}

interface HookEntry {
  matcher?: string
  hooks: HookCommand[]
}

type Settings = Record<string, unknown> & { hooks?: Record<string, HookEntry[]> }

const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`

export function hookCommand(wiring: SessionWiring): string {
  return `exec ${shellQuote(wiring.bun)} --no-env-file ${shellQuote(wiring.hookPath)} ${shellQuote(wiring.hookToken)}`
}

export function bridgeMcpConfig(wiring: SessionWiring): string {
  return JSON.stringify({ mcpServers: { scherff: { command: wiring.bun, args: ['--no-env-file', wiring.bridgePath] } } })
}

function ownEntry(event: (typeof HOOK_EVENTS)[number], command: string): HookEntry {
  if (event === 'PreToolUse') return { matcher: '*', hooks: [{ type: 'command', command, timeout: PRE_TOOL_USE_TIMEOUT_S }] }
  return { hooks: [{ type: 'command', command }] }
}

export function mergeSessionSettings(user: Settings, wiring: SessionWiring): Settings {
  const command = hookCommand(wiring)
  const hooks: Record<string, HookEntry[]> = { ...user.hooks }
  for (const event of HOOK_EVENTS) hooks[event] = [...(hooks[event] ?? []), ownEntry(event, command)]
  return { ...user, hooks }
}

export function connectionSettings(settings: Settings, env: Record<string, string | undefined>): Settings {
  const permissions = settings.permissions as Record<string, unknown> | undefined
  const given = settings.env as Record<string, unknown> | undefined
  const fixed = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, value ?? '']))
  return {
    ...settings,
    apiKeyHelper: '',
    env: { ...given, ...fixed },
    permissions: { ...permissions, defaultMode: 'default', disableAutoMode: 'disable' },
  }
}

export interface SettingsFlag {
  argv: string[]
  value?: string
}

export function takeSettingsFlag(argv: string[]): SettingsFlag {
  const rest: string[] = []
  let value: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a === '--') {
      rest.push(...argv.slice(i))
      break
    }
    const next = argv[i + 1]
    if (a === '--settings' && next !== undefined) {
      value = next
      i++
    } else if (a.startsWith('--settings=')) value = a.slice('--settings='.length)
    else rest.push(a)
  }
  return value === undefined ? { argv: rest } : { argv: rest, value }
}

export function loadUserSettings(value: string): Settings {
  try {
    const raw = value.trimStart().startsWith('{') ? value : readFileSync(value, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
    return parsed as Settings
  } catch (e) {
    throw new Error(t('wrapper.settingsUnreadable', { value }), { cause: e })
  }
}
