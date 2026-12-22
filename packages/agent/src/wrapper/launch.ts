import { accountEnv, connectionEnv, isTranslatedConnection, withEnv, type Account, type ModelChoice } from '../accounts/accounts'
import { t } from '../i18n/t'
import { shouldBridge, VALUE_FLAGS } from './bridge-args'
import { bridgeMcpConfig, connectionSettings, loadUserSettings, mergeSessionSettings, takeSettingsFlag, type SessionWiring } from './session-settings'

const CONNECTION_TOOLS = 'Bash,Read,Edit,Write,Glob,Grep'
const UNBRIDGED_START_FLAGS = new Set(['-p', '--print', '--bg', '--background'])
const CLOUD_FLAGS = new Set(['--cloud', '--teleport'])

export type LaunchEnv = Record<string, string | undefined>

export interface LaunchPlan {
  args: string[]
  env: LaunchEnv
}

export function launchedTag(env: LaunchEnv): string | undefined {
  return env.SCHERFF_LAUNCHED === '1' && env.SCHERFF_TAG ? env.SCHERFF_TAG : undefined
}

function optionsEnd(argv: string[]): number {
  const end = argv.indexOf('--')
  return end === -1 ? argv.length : end
}

function modelFlag(argv: string[]): string | undefined {
  let model: string | undefined
  for (let i = 0; i < optionsEnd(argv); i++) {
    const a = argv[i] ?? ''
    if (a === '--model') model = argv[++i]
    else if (a.startsWith('--model=')) model = a.slice('--model='.length)
    else if (VALUE_FLAGS.has(a)) i++
  }
  return model === '' ? undefined : model
}

function tokens(value: string | undefined): number | undefined {
  const count = Number(value)
  return Number.isInteger(count) && count > 0 ? count : undefined
}

function modelChoice(argv: string[], account: Account, env: LaunchEnv): ModelChoice | undefined {
  const id = modelFlag(argv)
  if (id === undefined) return undefined
  const context = tokens(env.SCHERFF_MODEL_CONTEXT) ?? account.api?.context
  const output = tokens(env.SCHERFF_MODEL_OUTPUT)
  return { id, ...(context === undefined ? {} : { context }), ...(output === undefined ? {} : { output }) }
}

function withTools(argv: string[]): string[] {
  const end = optionsEnd(argv)
  const options = argv.slice(0, end)
  if (options.some((a) => a === '--tools' || a.startsWith('--tools='))) return argv
  return [...options, '--tools', CONNECTION_TOOLS, ...argv.slice(end)]
}

function startsSession(argv: string[]): boolean {
  return shouldBridge(argv) || argv.slice(0, optionsEnd(argv)).some((a) => UNBRIDGED_START_FLAGS.has(a))
}

export function launchRefusal(argv: string[], account: Account): string | undefined {
  if (!isTranslatedConnection(account)) return undefined
  const names = argv.slice(0, optionsEnd(argv)).map((a) => a.split('=')[0] ?? a)
  const cloud = names.find((name) => CLOUD_FLAGS.has(name))
  if (cloud !== undefined) return t('wrapper.cloudUnsupported', { flag: cloud })
  return startsSession(argv) && modelFlag(argv) === undefined ? t('wrapper.modelRequired') : undefined
}

export function buildLaunch(argv: string[], account: Account, baseEnv: LaunchEnv, wiring: SessionWiring, newTag: () => string): LaunchPlan {
  const refusal = launchRefusal(argv, account)
  if (refusal !== undefined) throw new Error(refusal)
  const translated = isTranslatedConnection(account)
  const model = translated ? modelChoice(argv, account, baseEnv) : undefined
  const bridged = shouldBridge(argv)
  const overrides = { ...accountEnv(account), ...(model === undefined ? {} : connectionEnv(account, model)) }
  const env = withEnv(baseEnv, overrides)
  delete env.SCHERFF_LAUNCHED
  delete env.SCHERFF_MODEL_CONTEXT
  delete env.SCHERFF_MODEL_OUTPUT
  const strict = translated && startsSession(argv)
  if (!bridged) {
    delete env.SCHERFF_TAG
    delete env.SCHERFF_ACCOUNT_RESOLVED
    if (!strict) return { args: argv, env }
  }
  const taken = takeSettingsFlag(argv)
  const given = taken.value === undefined ? {} : loadUserSettings(taken.value)
  const merged = bridged ? mergeSessionSettings(given, wiring) : given
  const fixed = Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== 'CLAUDE_CONFIG_DIR'))
  const settings = strict ? connectionSettings(merged, fixed) : merged
  if (!bridged) return { args: ['--settings', JSON.stringify(settings), ...withTools(taken.argv)], env }
  env.SCHERFF_TAG = launchedTag(baseEnv) ?? newTag()
  env.SCHERFF_ACCOUNT_RESOLVED = account.id
  env.SCHERFF_ARGS = JSON.stringify(argv)
  const args = [
    '--mcp-config',
    bridgeMcpConfig(wiring),
    '--settings',
    JSON.stringify(settings),
    '--dangerously-load-development-channels',
    'server:scherff',
    ...(strict ? withTools(taken.argv) : taken.argv),
  ]
  return { args, env }
}
