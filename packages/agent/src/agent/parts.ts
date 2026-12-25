import { AcpModels } from '../acp/models'
import { ModelMenu } from '../tmux/model-menu'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { MachineFavorite } from '@scherff/protocol'
import { AccountManager } from '../accounts/login-manager'
import { claudeBin, isTranslatedConnection } from '../accounts/accounts'
import { PANE_POLL_MS } from '../accounts/login-flow'
import { ProviderAccounts } from '../accounts/provider-accounts'
import { probeAcpUsage } from '../acp/usage'
import type { ProviderConfig } from '../config/agent-config'
import { scherffHome } from '../config/home'
import type { AgentCore } from '../core/agent-core'
import { runGit, type RunGit } from '../git/run-git'
import { bootId } from '../sessions/boot-id'
import { InterruptedSessions } from '../sessions/interrupted'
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
import { buildProviders } from './provider-parts'
import type { ProviderInstaller } from '../providers/install'
import { PriceList } from '../cost/price-list'
import { TranscriptCost } from '../cost/transcript-cost'
import { ConnectionService } from '../connections/connection-service'
import { ModelMonitor } from '../connections/model-monitor'
import type { OwnAgents } from '../providers/own-agents'
import type { ProviderRegistry } from '../providers/registry'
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
  interrupted: InterruptedSessions
  acp: AcpSessions
  providerLogins: ProviderLogins
  providers: ProviderRegistry
  installer: ProviderInstaller
  ownAgents: OwnAgents
  accounts: AccountManager
  connections: ConnectionService
  models: ModelMonitor
  prices: PriceList
  providerAccounts: ProviderAccounts
  acpModels: AcpModels
  modelMenu: ModelMenu
  tails: TranscriptTails
  awake: KeepAwake | undefined
  usage: UsageBoard
  lifecycle: { stopped: boolean }
  failure(scope: string): (e: unknown) => void
}

function buildSessions(
  options: CreateAgentOptions,
  state: AgentState,
  projectsDir: string,
  clock: Clock,
  exec: Exec,
  home: string,
  costs: ReturnType<typeof buildCost>,
  models: () => ModelMonitor,
) {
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
    cost: costs.cost,
    translated: costs.translated,
    modelContext: (accountId, model) =>
      models()
        .get(accountId)
        .models.find((m) => m.id === model)?.context,
    ...(config.contextLimit === undefined ? {} : { contextLimit: config.contextLimit }),
  })
  return { launcher, table, prices: costs.prices }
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

function buildAcpModels(parts: UsageParts, providers: readonly ProviderConfig[], exec: Exec, core: () => AgentCore): AcpModels {
  return new AcpModels({
    providers,
    accounts: () => parts.providerAccounts.list(),
    env: (provider, accountId) => parts.providerAccounts.env(provider, accountId),
    exec,
    clock: parts.clock,
    onChange: () => {
      if (!parts.lifecycle.stopped) core().onAccountsChanged()
    },
  })
}

function buildAccountReaders(options: CreateAgentOptions, parts: UsageParts, providers: readonly ProviderConfig[], core: () => AgentCore) {
  const exec = options.runtime?.acpUsageExec ?? runCommand
  return { usage: buildUsage(options, parts, providers, exec, core), acpModels: buildAcpModels(parts, providers, exec, core) }
}

function buildCost(options: CreateAgentOptions, home: string, clock: Clock, failure: AgentParts['failure'], accounts: () => AccountManager) {
  const prices = new PriceList({
    home,
    config: options.config.prices,
    fetch,
    clock,
    hasApi: () =>
      accounts()
        .list()
        .some((a) => a.api !== undefined),
    onError: failure('prices'),
  })
  const cost = {
    transcripts: new TranscriptCost(prices),
    apiKind: (id: string) =>
      accounts()
        .list()
        .find((a) => a.id === id)?.api?.kind,
  }
  const translated = (id: string) =>
    accounts()
      .list()
      .some((a) => a.id === id && isTranslatedConnection(a))
  return { prices, cost, translated }
}

function buildModels(
  accounts: AccountManager,
  clock: Clock,
  lifecycle: AgentParts['lifecycle'],
  failure: AgentParts['failure'],
  core: () => AgentCore,
): ModelMonitor {
  return new ModelMonitor({
    accounts: () => accounts.list(),
    fetch,
    clock,
    onChange: () => {
      if (!lifecycle.stopped) core().onAccountsChanged()
    },
    onError: failure('connections'),
  })
}

const SESSIONS_SETTLE_MS = 60_000

function buildConnections(
  scherffHome: string,
  home: string,
  hubUrl: string,
  clock: Clock,
  models: ModelMonitor,
  table: SessionTable,
  prices: PriceList,
  lifecycle: AgentParts['lifecycle'],
  failure: AgentParts['failure'],
  core: () => AgentCore,
): ConnectionService {
  const started = clock.now()
  return new ConnectionService({
    scherffHome,
    home,
    hubUrl,
    models,
    inUse: (accountId) => table.list().some((s) => s.account === accountId && s.connected && s.status !== 'ended'),
    settled: () => clock.now() - started >= SESSIONS_SETTLE_MS,
    onChanged: () => {
      prices.refresh().catch(failure('prices'))
      if (!lifecycle.stopped) core().onAccountsChanged()
    },
    onError: failure('connections'),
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

type LoginParts = UsageParts & Pick<AgentParts, 'home' | 'exec' | 'usage' | 'acpModels'>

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
      parts.acpModels.forget(provider, accountId)
      if (email === undefined) parts.providerAccounts.setLoggedIn(provider, accountId, true)
      else parts.providerAccounts.saveEmail(provider, accountId, email)
      parts.usage.refresh(true)
    },
    onError: parts.failure('login'),
    ...(config.sessionPath === undefined ? {} : { path: config.sessionPath }),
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

function failureLogger(home: string): AgentParts['failure'] {
  return (scope) => (e) => {
    logError(home, scope, e)
  }
}

function buildAwake(options: CreateAgentOptions): KeepAwake | undefined {
  const { config, runtime } = options
  if (config.keepAwake !== true) return undefined
  if ((runtime?.platform ?? process.platform) !== 'darwin') throw new Error('keepAwake works only on macOS')
  return new KeepAwake(runtime?.awake)
}

export function buildParts(createOptions: CreateAgentOptions, core: () => AgentCore): AgentParts {
  const { config } = createOptions
  const runtime = createOptions.runtime ?? {}
  const home = createOptions.home ?? scherffHome()
  const userHome = runtime.userHome ?? homedir()
  const clock = runtime.clock ?? realClock
  const exec = runtime.exec ?? runCommand
  const failure = failureLogger(home)
  const state = new AgentState(join(home, 'state.json'))
  const projectsDir = runtime.projectsDir ?? join(userHome, '.claude', 'projects')
  const costs = buildCost(createOptions, home, clock, failure, () => accounts)
  const { launcher, table, prices } = buildSessions(createOptions, state, projectsDir, clock, exec, home, costs, () => models)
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
  const registered = buildProviders(createOptions, { home, userHome, exec, lifecycle, table, clock, failure }, core)
  const providers = registered.providers.active
  const providerAccounts = buildProviderAccounts(createOptions, providers, home, userHome, exec, state, lifecycle, failure, core)
  const base = { clock, accounts, providerAccounts, lifecycle, failure }
  const readers = buildAccountReaders(createOptions, base, providers, core)
  const models = buildModels(accounts, clock, lifecycle, failure, core)
  const awake = buildAwake(createOptions)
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
    interrupted: new InterruptedSessions({ state, table, bootId: runtime.bootId ?? (() => bootId(runtime.platform ?? process.platform, exec)) }),
    acp: buildAcp({ options: createOptions, home, clock, table, state, awake, core, failure, providers, providerAccounts, acpModels: readers.acpModels }),
    providerLogins: buildProviderLogins(createOptions, { ...base, home, exec, ...readers }, providers, core),
    ...registered,
    modelMenu: new ModelMenu(exec),
    tails: new TranscriptTails((tag, events) => {
      core().onMirror(tag, events)
    }),
    awake,
    ...readers,
    models,
    prices,
    connections: buildConnections(home, userHome, config.hubUrl, clock, models, table, prices, lifecycle, failure, core),
  }
}
