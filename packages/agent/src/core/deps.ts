import type { SubagentContext } from '../transcript/subagents'
import type {
  AgentToBridge,
  InstallableProvider,
  OwnAgent,
  OwnAgentInput,
  InterruptedSession,
  MemorySettings,
  HandoffReceipt,
  MachineFavorite,
  MirrorEvent,
  PastSession,
  ProviderAccount,
  ProviderModel,
  ProviderInfo,
  Recap,
  SessionInfo,
  SubagentSnapshot,
  TermView,
} from '@scherff/protocol'
import type { Account, ModelChoice } from '../accounts/accounts'
import type { RemoveResult } from '../accounts/login-manager'
import type { LoginEvents } from '../accounts/login-flow'
import type { Usage } from '../accounts/usage-probe'
import type { RunGit } from '../git/run-git'
import type { LineRead } from '../transcript/lines'
import type { ModelMenu } from '../tmux/model-menu'
import type { PaneTerminal } from '../tmux/pane-terminal'
import type { AnswerPick, Question } from '../tmux/question-screen'
import type { TypeResult } from '../tmux/question-typer'
import type { ConnectionService } from '../connections/connection-service'
import type { MemoryService } from '../memory/memory-service'
import type { ToolkitService } from '../toolkit/toolkit-service'
import type { PluginService } from '../toolkit/plugins/plugin-service'
import type { Clock } from '../util/clock'
import type { RolloverConfig } from './rollover-text'

export interface AgentLauncher {
  startNew(cwd: string, name?: string, accountId?: string, model?: ModelChoice): Promise<string>
  resume(cwd: string, sessionId: string, accountId?: string, name?: string, model?: ModelChoice): Promise<void>
  isHosted(tag: string, pid: number | undefined): Promise<boolean>
  stop(tag: string): Promise<void>
  stopIfDetached(tag: string): Promise<boolean>
  isDetached(tag: string): Promise<boolean>
  close(tag: string, pane?: string): Promise<boolean>
}

export interface AgentAcp {
  providers(): ProviderInfo[]
  has(provider: string): boolean
  owns(tag: string): boolean
  start(provider: string, cwd: string, name?: string, accountId?: string, model?: string): Promise<string>
  setModel(tag: string, model: string): Promise<void>
  modelOf(tag: string): string | undefined
  resume(provider: string, cwd: string, sessionId: string, name?: string, accountId?: string): Promise<void>
  switchAccount(provider: string, cwd: string, sessionId: string, accountId: string): Promise<void>
  inbound(tag: string, text: string): void
  verdict(tag: string, requestId: string, behavior: 'allow' | 'deny', optionId: string | undefined): void
  end(tag: string): Promise<boolean>
  past(provider: string, cwd: string, limit?: number): PastSession[]
}

export interface AgentProviderLogins {
  start(provider: string, target?: { accountId?: string | undefined; add?: true | undefined }): Promise<void>
  submitCode(provider: string, code: string): void
  uses(accountId: string): boolean
  resendAll(): void
}

export interface AgentProviderInstaller {
  install(provider: string): Promise<void>
  installable(): InstallableProvider[]
}

export interface AgentOwnAgents {
  add(input: OwnAgentInput): Promise<string>
  setMode(id: string, mode: string): void
  remove(id: string): void
  list(): OwnAgent[]
}

export interface AgentTyper {
  type(pane: string, questions: Question[], picks: AnswerPick[]): Promise<TypeResult>
}

export interface AgentLogins {
  startLogin(events: LoginEvents): boolean
  submitCode(text: string): Promise<void>
  cancelLogin(key: string): Promise<boolean>
  readonly flowId: string | undefined
  readonly loginUrl: string | undefined
  remove(id: string): Promise<RemoveResult>
}

export interface AgentTerm {
  open(pane: string, streamId: string): Promise<TermView | undefined>
  input(streamId: string, data: string): Promise<{ ok: boolean }>
  close(streamId: string): void
  closeAll(): void
}

export interface AgentActivity {
  open(tag: string, streamId: string): TermView | undefined
  has(streamId: string): boolean
  close(streamId: string): void
  closeAll(): void
}

export interface AgentHandoffDeps {
  git: RunGit
  configDir(accountId: string | undefined): string
}

export interface AgentCoreDeps {
  machineId: string
  name: string
  version: string
  favorites(): MachineFavorite[]
  isFolder(path: string): boolean
  sessions(): SessionInfo[]
  accounts(): Account[]
  providerAccounts?(): ProviderAccount[]
  ownsAccount?(accountId: string): boolean
  removeProviderAccount?(accountId: string): Promise<'removed' | 'missing'>
  storedCwd(sessionId: string): string | undefined
  storedCwds?(): string[]
  interrupted?(): InterruptedSession[]
  sendToBridge(tag: string, msg: AgentToBridge): boolean
  markBusy(tag: string): void
  markIdle(tag: string): void
  refreshCost?(tag: string): boolean
  setAccountForSession(sessionId: string, accountId: string): void
  launcher: AgentLauncher
  acp?: AgentAcp
  logins: AgentLogins
  providerLogins?: AgentProviderLogins
  providerInstaller?: AgentProviderInstaller
  ownAgents?: AgentOwnAgents
  typer?: AgentTyper
  modelMenu?: Pick<ModelMenu, 'pick'>
  claudeModels?: { offered: ProviderModel[]; of(sessionId: string): string | undefined; pick(tag: string, model: string): void }
  terminal?: Pick<PaneTerminal, 'run'>
  term?: AgentTerm
  activity?: AgentActivity
  inboxDir?: string
  drainMirror?(tag: string): MirrorEvent[]
  isExpected?(tag: string): boolean
  listPast?(cwd: string, limit?: number): PastSession[]
  recap?(transcriptPath: string): Recap
  subagents?(transcriptPath: string, now: number): SubagentSnapshot
  subagentContexts?(transcriptPath: string): SubagentContext[]
  readLines?(path: string, offset: number): LineRead
  transcriptPath?(sessionId: string, cwd: string | undefined): string | undefined
  onAccountsChanged?(): void
  onMemorySettings?(settings: MemorySettings | null): void
  memory?: MemoryService
  toolkit?: ToolkitService
  toolkitPlugins?: PluginService
  connections?: Pick<ConnectionService, 'apiOf' | 'sweep'> & Partial<Pick<ConnectionService, 'refreshModels'>>
  handoff?: AgentHandoffDeps
  rollover?: RolloverConfig
  scherffHome?: string
  reposDir?: string
  addFavorite?(favorite: MachineFavorite): void
  clock?: Clock
  alarmReplyTimeoutMs: number
  hookTimeoutMs?: number
  stopTimeoutMs?: number
  maxBatchBytes?: number
  newId?: () => string
  onError?(e: unknown): void
}

export interface UsageEntry {
  provider?: string
  accountId: string
  usage?: Usage
  missing?: true
}

export interface SyncPick {
  choice: 'local' | 'remote'
  token: string
}

export type Receipt = NonNullable<HandoffReceipt['git']>
