import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { MachineFavorite } from '@scherff/protocol'
import { AccountManager } from '../accounts/login-manager'
import { claudeBin } from '../accounts/accounts'
import { PANE_POLL_MS } from '../accounts/login-flow'
import { ProviderAccounts } from '../accounts/provider-accounts'
import { probeAcpUsage } from '../acp/usage'
import type { ProviderConfig } from '../config/agent-config'
import { scherffHome } from '../config/home'
import type { AgentCore } from '../core/agent-core'
import { runGit, type RunGit } from '../git/run-git'
import { SessionTable } from '../sessions/session-table'
import { AgentState } from '../state/agent-state'
import { processAlive, processStart } from '../jobs/alive'
import { FileJobStore } from '../jobs/job-store'
import { fileBytes, fileStat } from '../jobs/tail'
import { WorkerLineScanner } from '../jobs/scanner'
import { JobWatcher } from '../jobs/watcher'
import { KeepAwake } from '../tmux/keep-awake'
import { Launcher } from '../tmux/launcher'
import { ProviderLogins } from '../acp/login'
import type { AcpSessions } from '../acp/sessions'
import { ProviderInstaller } from '../providers/install'
import { ProviderRegistry } from '../providers/registry'
import { realClock, type Clock } from '../util/clock'
import { logError, runCommand, type Exec } from '../util/exec'
import { buildAcp } from './acp-wiring'
import type { CreateAgentOptions } from './options'
import { TranscriptTails } from './tails'
import { UsageBoard } from './usage-board'

export interface AgentParts {
  options: CreateAgentOptions
  home: string
  userHome: string
  projectsDir: string
  clock: Clock
  exec: Exec
  git: RunGit
  favorites: MachineFavorite[]
  state: AgentState
  jobs: JobWatcher
  table: SessionTable
  launcher: Launcher
  acp: AcpSessions
  providerLogins: ProviderLogins
  providers: ProviderRegistry
  installer: ProviderInstaller
  accounts: AccountManager
  providerAccounts: ProviderAccounts
  tails: TranscriptTails
  awake: KeepAwake | undefined
  usage: UsageBoard
  lifecycle: { stopped: boolean }
  failure(scope: string): (e: unknown) => void
}

function buildSessions(options: CreateAgentOptions, state: AgentState, projectsDir: string, clock: Clock, exec: Exec, home: string) {
  const { config } = options
  const launcher: Launcher = new Launcher(exec, options.runtime?.wrapperPath, {
    registered: (tag) => table.get(tag)?.connected === true,
    prefix: config.tmuxPrefix,
    home,
    ...(config.sessionPath === undefined ? {} : { path: config.sessionPath }),
  })
  const table: SessionTable = new SessionTable({
    state,
    projectsDir,
    hint: (tag) => launcher.expected.get(tag),
    clock,
    ...(config.contextLimit === undefined ? {} : { contextLimit: config.contextLimit }),
  })
  return { launcher, table }
}

type UsageParts = Pick<AgentParts, 'clock' | 'accounts' | 'providerAccounts' | 'lifecycle' | 'failure'>

function buildUsage(options: CreateAgentOptions, parts: UsageParts, providers: readonly ProviderConfig[], exec: Exec, core: () => AgentCore): UsageBoard {
  const probe = options.runtime?.usageProbe
  return new UsageBoard({
    ...(probe ? { claude: probe } : {}),
    claudeAccounts: () => parts.accounts.list(),
    providerAccounts: parts.providerAccounts,
    providers,
    acpProbe: (provider, _account, env) => {
      const { usage } = provider
      if (usage === undefined) throw new Error(`provider ${provider.id} has no usage command`)
      return probeAcpUsage(usage, { ...process.env, ...env }, exec)
    },
    clock: parts.clock,
    onChange: (entries) => {
      if (!parts.lifecycle.stopped) core().onUsage(entries)
    },
    onError: parts.failure('usage'),
  })
}

function buildProviderAccounts(
  options: CreateAgentOptions,
  providers: readonly ProviderConfig[],
  home: string,
  userHome: string,
  exec: Exec,
  state: AgentState,
  lifecycle: AgentParts['lifecycle'],
  failure: AgentParts['failure'],
  core: () => AgentCore,
): ProviderAccounts {
  return new ProviderAccounts({
    home,
    providers,
    userHome,
    exec,
    security: options.runtime?.security ?? runCommand,
    platform: options.runtime?.platform ?? process.platform,
    forget: (accountId) => {
      state.forgetAccount(accountId)
    },
    onChange: () => {
      if (!lifecycle.stopped) core().onAccountsChanged()
    },
    onError: failure('accounts'),
  })
}

type LoginParts = UsageParts & Pick<AgentParts, 'home' | 'exec' | 'usage'>

function buildProviderLogins(options: CreateAgentOptions, parts: LoginParts, providers: readonly ProviderConfig[], core: () => AgentCore): ProviderLogins {
  const { config, runtime } = options
  return new ProviderLogins({
    providers,
    exec: parts.exec,
    clock: parts.clock,
    prefix: config.tmuxPrefix,
    home: parts.home,
    machine: config.name,
    pollMs: runtime?.loginPollMs ?? PANE_POLL_MS,
    send: (msg) => core().providerLoginMessage(msg),
    accounts: parts.providerAccounts,
    loggedIn: (provider, accountId, email) => {
      if (email === undefined) parts.providerAccounts.setLoggedIn(provider, accountId, true)
      else parts.providerAccounts.saveEmail(provider, accountId, email)
      parts.usage.refresh(true)
    },
    onError: parts.failure('login'),
    ...(config.sessionPath === undefined ? {} : { path: config.sessionPath }),
  })
}

interface InstallerParts {
  registry: ProviderRegistry
  home: string
  userHome: string
  exec: Exec
  lifecycle: AgentParts['lifecycle']
}

function buildInstaller(options: CreateAgentOptions, parts: InstallerParts, core: () => AgentCore): ProviderInstaller {
  return new ProviderInstaller({
    registry: parts.registry,
    home: parts.home,
    userHome: parts.userHome,
    machine: options.config.name,
    exec: parts.exec,
    fetch: options.runtime?.fetch ?? fetch,
    newId: randomUUID,
    announce: () => {
      if (!parts.lifecycle.stopped) core().onProvidersChanged()
    },
  })
}

function buildJobs(
  options: CreateAgentOptions,
  home: string,
  clock: Clock,
  lifecycle: AgentParts['lifecycle'],
  failure: AgentParts['failure'],
  core: () => AgentCore,
): JobWatcher {
  const { silenceMinutes, reportSeconds, readChunkBytes, readBudgetBytes, keepHours, maxLineChars, scanBudgetMs, scanGraceMs, maxRunning } = options.config.jobs
  return new JobWatcher({
    clock,
    settings: { silenceMinutes, reportSeconds, readChunkBytes, readBudgetBytes, keepHours, maxLineChars, scanBudgetMs, scanGraceMs, maxRunning },
    store: new FileJobStore(join(home, 'jobs.json')),
    read: fileBytes,
    scanner: new WorkerLineScanner(),
    stat: fileStat,
    alive: processAlive,
    startOf: processStart,
    failure: failure('jobs'),
    send: (msg) => !lifecycle.stopped && core().jobMessage(msg),
    newId: randomUUID,
  })
}

export function buildParts(createOptions: CreateAgentOptions, core: () => AgentCore): AgentParts {
  const { config } = createOptions
  const runtime = createOptions.runtime ?? {}
  const home = createOptions.home ?? scherffHome()
  const userHome = runtime.userHome ?? homedir()
  const clock = runtime.clock ?? realClock
  const exec = runtime.exec ?? runCommand
  if (config.keepAwake === true && (runtime.platform ?? process.platform) !== 'darwin') throw new Error('keepAwake works only on macOS')
  const failure = (scope: string) => (e: unknown) => {
    logError(home, scope, e)
  }
  const state = new AgentState(join(home, 'state.json'))
  const projectsDir = runtime.projectsDir ?? join(userHome, '.claude', 'projects')
  const { launcher, table } = buildSessions(createOptions, state, projectsDir, clock, exec, home)
  const accounts = new AccountManager({
    exec,
    state,
    clock,
    scherffHome: home,
    home: userHome,
    bin: () => claudeBin(home, userHome),
    tmuxPrefix: config.tmuxPrefix,
    onError: failure('accounts'),
    knownIds: () => providerAccounts.ids(),
    ...(config.sessionPath === undefined ? {} : { path: config.sessionPath }),
  })
  const lifecycle = { stopped: false }
  const registry = new ProviderRegistry({ configured: config.providers, userHome, sessionPath: config.sessionPath, home, envPath: runtime.processPath })
  const providers = registry.active
  const providerAccounts = buildProviderAccounts(createOptions, providers, home, userHome, exec, state, lifecycle, failure, core)
  const base = { clock, accounts, providerAccounts, lifecycle, failure }
  const usage = buildUsage(createOptions, base, providers, runtime.acpUsageExec ?? runCommand, core)
  const awake = config.keepAwake === true ? new KeepAwake(runtime.awake) : undefined
  return {
    ...base,
    options: createOptions,
    home,
    userHome,
    projectsDir,
    exec,
    git: runtime.git ?? runGit,
    favorites: [...config.favorites],
    state,
    jobs: buildJobs(createOptions, home, clock, lifecycle, failure, core),
    table,
    launcher,
    acp: buildAcp({ options: createOptions, home, clock, table, state, awake, core, failure, providers, providerAccounts }),
    providerLogins: buildProviderLogins(createOptions, { ...base, home, exec, usage }, providers, core),
    providers: registry,
    installer: buildInstaller(createOptions, { registry, home, userHome, exec, lifecycle }, core),
    tails: new TranscriptTails((tag, events) => {
      core().onMirror(tag, events)
    }),
    awake,
    usage,
  }
}
