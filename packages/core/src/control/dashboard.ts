import type { ProviderAccount, Usage } from '@scherff/protocol'
import type {
  AlarmEntry,
  AlarmLimits,
  ChatPanel,
  DashboardAction,
  JobEntry,
  DashboardState,
  ConnectionPanel,
  GuardPanel,
  MemoryPanel,
  PluginDashboardButton,
  ToolkitPanel,
} from '@scherff/sdk'
import type { EventBus } from '../bus/event-bus'
import { continueTargets, sessionAccount } from '../flow/context'
import { accountOfSession, lastModel } from './models'
import type { Links, LinkedMessageType } from '../links/links'
import { DEFAULT_PROVIDER, sendsPermissionOptions } from '../providers'
import type { HubSession } from '../sessions/directory'
import { scherffTitle } from '../sessions/titles'
import { accountLabel, lastAccount } from './common'
import type { ProviderInstalls } from './provider-install'
import type { ControlDeps } from './common'
import { nextReset, quotaLevel } from './quota'

type Machines = DashboardState['machines']
type Sessions = DashboardState['sessions']

interface Collected {
  state: DashboardState
  nextReset: number | undefined
}

export interface MemorySource {
  panel(): Promise<MemoryPanel>
}

export interface ConnectionSource {
  panel(): Promise<ConnectionPanel[] | undefined>
}

export interface GuardSource {
  panel(): Promise<GuardPanel>
}

export interface ChatSource {
  panel(): Promise<ChatPanel>
}

export interface ToolkitSource {
  panel(): Promise<ToolkitPanel>
}

export interface AlarmSource {
  entries(): Promise<AlarmEntry[]>
  settings(): Promise<{ defaults: AlarmLimits; effective: AlarmLimits }>
}

export interface JobSource {
  entries(): Promise<JobEntry[]>
}

interface SessionExtra {
  title: string | undefined
  autoAccept: boolean | undefined
}

const TRIGGERS: LinkedMessageType[] = ['hello', 'accounts', 'usage', 'favorites', 'sessionEvent', 'mirror', 'login', 'memoryStatus', 'toolkitStatus']

const MAX_TIMER_MS = 2 ** 31 - 1

function gaugesOf(s: HubSession, withContext: boolean): Pick<Sessions[number], 'context' | 'cost'> {
  const context = withContext && s.contextUsed !== undefined && s.contextLimit !== undefined ? { used: s.contextUsed, limit: s.contextLimit } : undefined
  return { ...(context === undefined ? {} : { context }), ...(s.cost === undefined ? {} : { cost: s.cost }) }
}

function fingerprint(state: DashboardState): string {
  const sessions = state.sessions.map((s) => ({ ...s, actions: s.actions.map((b) => ({ action: b.action, label: b.label })) }))
  return JSON.stringify({ ...state, sessions })
}

function accountEntry(
  account: ProviderAccount,
  usage: Usage | undefined,
  last: string | undefined,
  removable: boolean,
  usageMissing: boolean,
  model: string | undefined,
): Machines[number]['accounts'][string][number] {
  return {
    id: account.id,
    label: accountLabel(account),
    isDefault: account.isDefault,
    ...(account.api === undefined ? {} : { api: account.api }),
    ...(account.models === undefined ? {} : { models: account.models }),
    ...(model !== undefined && account.models?.some((m) => m.id === model) === true ? { lastModel: model } : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(usage === undefined && usageMissing ? { usageMissing: true as const } : {}),
    removable: removable && !account.isDefault,
    ...(account.loggedIn === false ? { loggedOut: true as const } : {}),
    ...(account.loggedIn === true && account.email === undefined ? { loggedIn: true as const } : {}),
    ...(last === account.id ? { last: true as const } : {}),
  }
}

function modelOf(s: HubSession): { model?: string } {
  const model = s.modelChoice ?? s.model
  return model === undefined ? {} : { model }
}

export class Dashboard {
  private published = ''
  private readonly pluginButtons = new Map<string, PluginDashboardButton[]>()
  private queued = false
  private pending = 0
  private chain: Promise<void> = Promise.resolve()
  private timer: unknown
  private alarms: AlarmSource | undefined
  private jobs: JobSource | undefined
  private memory: MemorySource | undefined
  private toolkit: ToolkitSource | undefined
  private connections: ConnectionSource | undefined
  private guard: GuardSource | undefined
  private chat: ChatSource | undefined
  private readonly failure: (e: unknown) => void

  constructor(
    private readonly deps: ControlDeps,
    private readonly bus: EventBus,
    private readonly installs: ProviderInstalls,
  ) {
    this.failure = deps.log('control')
  }

  async state(): Promise<DashboardState> {
    return (await this.collect()).state
  }

  setPluginButtons(plugin: string, buttons: PluginDashboardButton[]): void {
    if (buttons.length === 0) this.pluginButtons.delete(plugin)
    else this.pluginButtons.set(plugin, buttons)
    this.schedule()
  }

  setAlarms(source: AlarmSource): void {
    this.alarms = source
    this.schedule()
  }

  setJobs(source: JobSource): void {
    this.jobs = source
    this.schedule()
  }

  setMemory(source: MemorySource): void {
    this.memory = source
    this.schedule()
  }

  setToolkit(source: ToolkitSource): void {
    this.toolkit = source
    this.schedule()
  }

  setConnections(source: ConnectionSource): void {
    this.connections = source
    this.schedule()
  }

  setGuard(source: GuardSource): void {
    this.guard = source
    this.schedule()
  }

  setChat(source: ChatSource): void {
    this.chat = source
    this.schedule()
  }

  schedule(): void {
    if (this.queued) return
    this.queued = true
    this.pending += 1
    queueMicrotask(() => {
      this.queued = false
      this.chain = this.chain
        .then(() => this.publish())
        .catch(this.failure)
        .finally(() => {
          this.pending -= 1
        })
    })
  }

  async settled(): Promise<void> {
    while (this.pending > 0) await this.chain
  }

  attach(): () => void {
    const { links } = this.deps
    const refresh = (): void => {
      this.schedule()
    }
    const stops = [...TRIGGERS.map((type) => links.onMessage(type, refresh)), links.onGone(refresh)]
    return () => {
      for (const stop of stops) stop()
      this.stop()
    }
  }

  stop(): void {
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer)
    this.timer = undefined
  }

  private async publish(): Promise<void> {
    const { state, nextReset: reset } = await this.collect()
    this.rearm(reset)
    const key = fingerprint(state)
    if (key === this.published) return
    this.published = key
    await this.bus.publish({ type: 'dashboard.updated', state })
  }

  private rearm(reset: number | undefined): void {
    this.stop()
    if (reset === undefined) return
    const { clock } = this.deps
    this.timer = clock.setTimeout(
      () => {
        this.timer = undefined
        this.schedule()
      },
      Math.min(reset - clock.now() + 1000, MAX_TIMER_MS),
    )
  }

  private async panels(): Promise<Pick<DashboardState, 'memory' | 'toolkit' | 'connections' | 'guard' | 'chat'>> {
    const memory = await this.memory?.panel()
    const toolkit = await this.toolkit?.panel()
    const connections = await this.connections?.panel()
    const guard = await this.guard?.panel()
    const chat = await this.chat?.panel()
    return {
      ...(memory === undefined ? {} : { memory }),
      ...(toolkit === undefined ? {} : { toolkit }),
      ...(connections === undefined ? {} : { connections }),
      ...(guard === undefined ? {} : { guard }),
      ...(chat === undefined ? {} : { chat }),
    }
  }

  private async collect(): Promise<Collected> {
    const { store, clock, config } = this.deps
    const usages = new Map<string, Usage[]>()
    const machines = await this.machineEntries(usages)
    const now = clock.now()
    const quota: DashboardState['quota'] = {}
    const all: Usage[] = []
    for (const [provider, list] of usages) {
      if (provider !== DEFAULT_PROVIDER && list.length === 0) continue
      quota[provider] = quotaLevel(list, config.quota, now)
      all.push(...list)
    }
    quota[DEFAULT_PROVIDER] ??= quotaLevel([], config.quota, now)
    const alarmPart = await this.alarmPart()
    const jobs = await this.jobs?.entries().catch((e: unknown) => {
      this.failure(e)
      return []
    })
    const sync = config.syncTimeoutSeconds === undefined ? undefined : await store.settings.syncOn()
    const panels = await this.panels()
    const state: DashboardState = {
      mode: await store.settings.mode(),
      mirror: await store.settings.mirror(),
      ...(sync === undefined ? {} : { sync }),
      sessions: await this.sessionEntries(),
      machines,
      quota,
      plugins: [...this.pluginButtons.keys()].sort().flatMap((plugin) => this.pluginButtons.get(plugin) ?? []),
      alarms: alarmPart.alarms,
      jobs: jobs ?? [],
      ...(alarmPart.alarmSettings === undefined ? {} : { alarmSettings: alarmPart.alarmSettings }),
      ...panels,
    }
    return { state, nextReset: nextReset(all, now) }
  }

  private async alarmPart(): Promise<Pick<DashboardState, 'alarms' | 'alarmSettings'>> {
    const { alarms } = this
    if (alarms === undefined) return { alarms: [] }
    const entries = await alarms.entries().catch((e: unknown) => {
      this.failure(e)
      return []
    })
    const alarmSettings = await alarms.settings().catch((e: unknown) => {
      this.failure(e)
      return undefined
    })
    return { alarms: entries, ...(alarmSettings === undefined ? {} : { alarmSettings }) }
  }

  private async machineEntries(usages: Map<string, Usage[]>): Promise<Machines> {
    const { links } = this.deps
    const entries: Machines = []
    for (const machine of await this.deps.machines()) {
      const online = links.isOnline(machine.id)
      const accounts: Machines[number]['accounts'] = {}
      if (online) {
        const declared = links.providersOf(machine.id).map((p) => p.id)
        const providers = [DEFAULT_PROVIDER, ...declared.filter((p) => p !== DEFAULT_PROVIDER && links.accounts(machine.id, p).length > 0)]
        for (const provider of providers) {
          const byAccount = links.usage(machine.id, provider)
          const removable = links.capabilitiesOf(machine.id, provider).accounts
          const lastId = await lastAccount(this.deps, machine.id, provider)
          accounts[provider] = await Promise.all(
            links.accounts(machine.id, provider).map(async (a) => {
              const model = a.models === undefined ? undefined : await lastModel(this.deps, machine.id, provider, a.id)
              return accountEntry(a, byAccount.get(a.id), lastId, removable, links.usageMissing(machine.id, provider, a.id), model)
            }),
          )
          usages.set(provider, [...(usages.get(provider) ?? []), ...[...byAccount.values()].filter((u) => u !== undefined)])
        }
      }
      const memory = links.memoryOf(machine.id)
      const toolkit = links.toolkitOf(machine.id)
      const ownAgents = links.ownAgentsOf(machine.id)
      const connectionKinds = links.connectionKindsOf(machine.id)
      entries.push({
        id: machine.id,
        name: machine.name,
        online,
        favorites: links.favorites(machine.id),
        accounts,
        providers: links.providersOf(machine.id),
        providerLabels: links.providerLabelsOf(machine.id),
        installable: links.installableOf(machine.id),
        installing: this.installs.installing(machine.id),
        ...(ownAgents === undefined ? {} : { ownAgents }),
        ...(memory === undefined ? {} : { memory }),
        ...(toolkit === undefined ? {} : { toolkit }),
        ...(links.supportsToolkitPlugins(machine.id) ? { toolkitPlugins: true as const } : {}),
        ...(links.supportsConnections(machine.id) ? { connections: true as const } : {}),
        ...(links.supportsHubConnections(machine.id) ? { hubConnections: true as const } : {}),
        ...(connectionKinds === undefined ? {} : { connectionKinds }),
      })
    }
    return entries
  }

  private async sessionEntries(): Promise<Sessions> {
    const { directory, links } = this.deps
    const machines = await this.deps.machines()
    const entries: Sessions = []
    for (const s of directory.list()) {
      if (s.conversationId === undefined) continue
      const live = s.connected && s.status !== 'ended'
      const away = s.away === true && !links.isOnline(s.machineId)
      if (!live && !away) continue
      const conversation = await this.deps.store.conversations.get(s.conversationId)
      const name = machines.find((m) => m.id === s.machineId)?.name ?? s.machineId
      if (!live) {
        if (conversation?.status !== 'closed') entries.push(this.awayEntry(s, s.conversationId, name, links, scherffTitle(conversation)))
        continue
      }
      const title = scherffTitle(conversation)
      const autoAccept = sendsPermissionOptions(s.provider) ? await this.deps.store.settings.autoAccept(s.conversationId) : undefined
      entries.push(this.sessionEntry(s, s.conversationId, name, links, { title, autoAccept }))
    }
    return entries
  }

  private awayEntry(s: HubSession, conversationId: string, machineName: string, links: Links, title: string | undefined): Sessions[number] {
    const capabilities = links.capabilitiesOf(s.machineId, s.provider)
    return {
      conversationId,
      title: title ?? this.deps.directory.lead(s).title,
      status: s.status,
      machineId: s.machineId,
      machineName,
      provider: s.provider,
      capabilities: {
        ...capabilities,
        accounts: false,
        usage: false,
        context: false,
        rollover: false,
        compact: false,
        terminal: false,
        activity: false,
        subagents: false,
        login: false,
      },
      offline: true,
      actions: [],
    }
  }

  private sessionEntry(s: HubSession, conversationId: string, machineName: string, links: Links, extra: SessionExtra): Sessions[number] {
    const { title, autoAccept } = extra
    const { directory } = this.deps
    const capabilities = links.capabilitiesOf(s.machineId, s.provider)
    const account = sessionAccount({ accounts: (m, p) => links.accounts(m, p), directory }, s)
    const models = accountOfSession(links, directory, s)?.models
    const actions: DashboardAction[] = [{ action: { type: 'session.close', conversationId, confirm: false }, label: { code: 'button_stop' } }]
    if (capabilities.accounts && account?.switchable === true && s.sessionId !== undefined) {
      actions.push({ action: { type: 'session.switchAccount', conversationId }, label: { code: 'button_switch_account' } })
    }
    if (capabilities.rollover && continueTargets({ accounts: (m, p) => links.accounts(m, p), directory }, s).length > 0) {
      actions.push({ action: { type: 'session.continueWith', conversationId }, label: { code: 'button_continue_with' } })
    }
    return {
      conversationId,
      title: title ?? directory.lead(s).title,
      status: s.status,
      machineId: s.machineId,
      machineName,
      provider: s.provider,
      capabilities,
      ...(account?.switchable === true ? { account: account.label } : {}),
      ...(models === undefined ? {} : { models, ...modelOf(s) }),
      ...gaugesOf(s, capabilities.context),
      ...(autoAccept === undefined ? {} : { autoAccept }),
      actions,
    }
  }
}
