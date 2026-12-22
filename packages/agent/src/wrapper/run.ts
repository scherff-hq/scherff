import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { authStatus, isTranslatedConnection, listAccounts, type Account } from '../accounts/accounts'
import { DEFAULT_ACCOUNT_ID } from '../accounts/default-account'
import { loadAgentConfig, type AgentConfig } from '../config/agent-config'
import { scherffHome } from '../config/home'
import { resolveLocale, setLocale, t } from '../i18n/t'
import { AgentState } from '../state/agent-state'
import { DEFAULT_TMUX_PREFIX } from '../tmux/launcher'
import { confirmStartupPrompts, isTrustedDir } from '../tmux/startup-prompts'
import { runCommand } from '../util/exec'
import { pickLaunchAccount, promptAccount } from './account-pick'
import { shouldBridge } from './bridge-args'
import { hookToken } from '../local/hook-token'
import { resolveClaude } from './claude-path'
import { buildLaunch, launchedTag, launchRefusal } from './launch'
import type { SessionWiring } from './session-settings'
import { askTrust, syncFromAgent } from './sync-client'
import { shouldSync } from './sync'
import { onSigint, terminalPrompt, waitForKey } from './terminal'
import { LAUNCH_FILE_ENV, readLaunchFile, runTmuxPlan, tmuxKill, tmuxPlan, WRAPPED_ENV, writeLaunchFile } from './tmux-plan'

const BIN_DIR = join(import.meta.dir, '..', '..', 'bin')

const wiringFor = (home: string): SessionWiring => ({
  bun: process.execPath,
  hookPath: join(BIN_DIR, 'scherff-hook.ts'),
  hookToken: hookToken(home),
  bridgePath: join(BIN_DIR, 'scherff-bridge.ts'),
})

const KEPT_ENV = ['TMUX', 'TMUX_PANE', 'TERM', WRAPPED_ENV]

function restoreLaunch(argv: string[]): string[] {
  const file = process.env[LAUNCH_FILE_ENV]
  if (!file) return argv
  const launch = readLaunchFile(file)
  const keep = KEPT_ENV.map((key) => [key, process.env[key]] as const)
  for (const key of Object.keys(process.env)) Reflect.deleteProperty(process.env, key)
  Object.assign(process.env, launch.env)
  for (const [key, value] of keep) if (value !== undefined) process.env[key] = value
  return launch.argv
}

function loadConfig(home: string): AgentConfig | undefined {
  try {
    return loadAgentConfig(home)
  } catch {
    return undefined
  }
}

const warn = (text: string) => process.stderr.write(`${text}\n`)

async function syncStart(home: string): Promise<void> {
  const prompt = terminalPrompt()
  try {
    await syncFromAgent(home, process.cwd(), { write: prompt.write, readLine: prompt.readLine, interrupt: onSigint })
  } finally {
    prompt.close()
  }
}

function runInTmux(argv: string[], home: string, prefix: string, tty: boolean, tmux: string | undefined): number | undefined {
  const id = crypto.randomUUID().slice(0, 8)
  const launchFile = join(home, `launch-${id}.json`)
  const plan = tmuxPlan(argv, process.env, { tty, tmux, self: [process.execPath, '--no-env-file', Bun.main], cwd: process.cwd(), id, launchFile, prefix })
  if (!plan || tmux === undefined) return undefined
  writeLaunchFile(launchFile, process.env, argv)
  const run = (cmd: string[]) => Bun.spawnSync(cmd, { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }).exitCode
  const code = runTmuxPlan(plan, tmuxKill(tmux, prefix, id), run)
  try {
    unlinkSync(launchFile)
  } catch {
    return code
  }
  return code
}

async function chooseAccount(list: Account[], claude: string): Promise<Account | undefined> {
  const shown = await Promise.all(
    list.map(async (a) => {
      if (a.email !== undefined || !a.isDefault) return a
      const status = await authStatus(a, runCommand, claude)
      return status.email === undefined ? a : { ...a, email: status.email }
    }),
  )
  const prompt = terminalPrompt()
  const release = onSigint(() => process.exit(130))
  try {
    const picked = await promptAccount(shown, prompt)
    return picked && list.find((a) => a.id === picked.id)
  } finally {
    release()
    prompt.close()
  }
}

function watchStartupPrompts(config: AgentConfig | undefined, home: string, isDone: () => boolean): void {
  const pane = process.env.TMUX_PANE
  if (!pane) return
  const ask = (signal: AbortSignal) => askTrust(home, process.cwd(), signal)
  const trust = isTrustedDir(process.cwd(), config?.trustedDirs ?? [])
  confirmStartupPrompts(runCommand, pane, { trust, finished: isDone, ask }).catch(() => undefined)
}

async function knownAccountRefusal(argv: string[], home: string, config: AgentConfig | undefined): Promise<string | undefined> {
  if (!config) return undefined
  const forced = process.env.SCHERFF_ACCOUNT
  const picked = await pickLaunchAccount(
    argv,
    { interactive: false, ...(forced ? { forced } : {}), launched: launchedTag(process.env) !== undefined },
    listAccounts({ scherffHome: home }),
    () => Promise.resolve(undefined),
  )
  return picked.kind === 'account' ? launchRefusal(picked.argv, picked.account) : undefined
}

function warnWithoutTmux(argv: string[], tty: boolean, tmux: string | undefined): void {
  const bridged = shouldBridge(argv) && !process.env.TMUX && process.env[WRAPPED_ENV] !== '1' && process.env.SCHERFF_LAUNCHED !== '1'
  if (tty && !tmux && bridged) warn(t('wrapper.noTmux'))
}

export async function runWrapper(rawArgv: string[], selfPath: string): Promise<number> {
  const argv = restoreLaunch(rawArgv)
  const home = scherffHome(process.env)
  const config = loadConfig(home)
  setLocale(resolveLocale(config?.locale, process.env))
  const found = resolveClaude(home, selfPath)
  if ('error' in found) {
    warn(found.error)
    return 127
  }
  const prefix = config?.tmuxPrefix ?? DEFAULT_TMUX_PREFIX
  const tty = process.stdin.isTTY && process.stdout.isTTY
  const tmux = Bun.which('tmux') ?? undefined
  const refusal = await knownAccountRefusal(argv, home, config)
  if (refusal !== undefined) {
    warn(refusal)
    return 2
  }
  if (shouldSync(argv, process.env, tty)) await syncStart(home).catch(() => undefined)
  const outer = runInTmux(argv, home, prefix, tty, tmux)
  if (outer !== undefined) return outer
  warnWithoutTmux(argv, tty, tmux)
  return launchClaude(argv, found.path, home, config)
}

function lastAccountOf(state: AgentState | undefined, config: AgentConfig | undefined): { lastAccount?: string | undefined } {
  return { lastAccount: config ? state?.lastAccount(config.machineId) : undefined }
}

async function launchClaude(argv: string[], claude: string, home: string, config: AgentConfig | undefined): Promise<number> {
  let accounts: Account[] = [{ id: DEFAULT_ACCOUNT_ID, isDefault: true }]
  if (config) accounts = listAccounts({ scherffHome: home })
  else warn(t('wrapper.configUnreadable'))
  const state = config ? new AgentState(join(home, 'state.json')) : undefined
  const picked = await pickLaunchAccount(
    argv,
    {
      ...lastAccountOf(state, config),
      interactive: process.stdin.isTTY,
      ...(process.env.SCHERFF_ACCOUNT ? { forced: process.env.SCHERFF_ACCOUNT } : {}),
      launched: launchedTag(process.env) !== undefined,
    },
    accounts,
    (list) => chooseAccount(list, claude),
  )
  if (picked.kind === 'cancelled') return 130
  if (picked.kind === 'error') {
    warn(picked.message)
    return 2
  }
  if (picked.remember && config) state?.setLastAccount(config.machineId, picked.account.id)
  let plan
  try {
    plan = buildLaunch(picked.argv, picked.account, process.env, wiringFor(home), () => crypto.randomUUID())
  } catch (e) {
    warn(e instanceof Error ? e.message : String(e))
    if (process.env[WRAPPED_ENV] === '1' && isTranslatedConnection(picked.account)) {
      warn(t('wrapper.pressKey'))
      await waitForKey()
    }
    return 2
  }
  return spawnClaude(claude, plan.args, plan.env, picked.argv, home, config)
}

async function spawnClaude(
  claude: string,
  args: string[],
  env: Record<string, string | undefined>,
  argv: string[],
  home: string,
  config: AgentConfig | undefined,
): Promise<number> {
  const child = Bun.spawn([claude, ...args], { env, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' })
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      child.kill(sig)
    })
  }
  let exited = false
  if (process.env.SCHERFF_LAUNCHED !== '1' && shouldBridge(argv)) watchStartupPrompts(config, home, () => exited)
  const code = await child.exited
  exited = true
  return code
}
