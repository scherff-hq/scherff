import { NON_RETRYABLE, RpcError } from '@scherff/protocol'
import type {
  AgentToHub,
  CloseReason,
  CommandArgs,
  CommandName,
  CommandResult,
  InstallableProvider,
  MachineFavorite,
  MemorySettings,
  MemoryStatus,
  OwnAgent,
  ProviderAccount,
  ProviderInfo,
  AlarmReply,
  JobTicketReply,
  SyncReply,
  ToolkitSettings,
  ToolkitStatus,
  TranscriptOffsets,
  Usage,
} from '@scherff/protocol'
import type { ProviderCapabilities } from '@scherff/sdk'
import { createProviderLookup, DEFAULT_PROVIDER } from '../providers'
import type { ProviderLookup } from '../providers'
import { ProviderLabels } from './provider-labels'
import type { ServerConnection } from '../wire/server-conn'
import { Link } from './link'
import { PluginRouter, pluginEnvelope } from './plugins'
import type { PluginHandler } from './plugins'

export type LinkedMessage = Exclude<AgentToHub, { type: 'result' | 'ping' | 'pong' | 'plugin' }>
export type LinkedMessageType = LinkedMessage['type']
export type LinkedMessageOf<T extends LinkedMessageType> = Extract<LinkedMessage, { type: T }>

export interface Links extends ProviderLookup {
  connect(conn: ServerConnection): void
  isOnline(machineId: string): boolean
  whenReady(machineId: string): Promise<void>
  command<N extends CommandName>(machineId: string, name: N, args: CommandArgs<N>): Promise<CommandResult<N>>
  hookReply(machineId: string, hookId: string, response: Record<string, unknown>): boolean
  trustReply(machineId: string, requestId: string, trust: boolean): boolean
  syncReply(machineId: string, reply: Omit<SyncReply, 'type'>): boolean
  alarmReply(machineId: string, reply: Omit<AlarmReply, 'type'>): boolean
  jobTicketReply(machineId: string, reply: Omit<JobTicketReply, 'type'>): boolean
  transcriptOffsets(machineId: string, offsets: TranscriptOffsets['offsets']): boolean
  accounts(machineId: string, provider: string): ProviderAccount[]
  usage(machineId: string, provider: string): ReadonlyMap<string, Usage | undefined>
  usageMissing(machineId: string, provider: string, accountId: string): boolean
  favorites(machineId: string): MachineFavorite[]
  connectionKindsOf(machineId: string): string[] | undefined
  providerLabelsOf(machineId: string): Record<string, string>
  installableOf(machineId: string): InstallableProvider[]
  ownAgentsOf(machineId: string): OwnAgent[] | undefined
  memorySettings(machineId: string, settings: MemorySettings | null): boolean
  supportsMemory(machineId: string): boolean
  memoryOf(machineId: string): MemoryStatus | undefined
  toolkitSettings(machineId: string, settings: ToolkitSettings): boolean
  supportsToolkit(machineId: string): boolean
  supportsToolkitPlugins(machineId: string): boolean
  toolkitOf(machineId: string): ToolkitStatus | undefined
  supportsConnections(machineId: string): boolean
  supportsHubConnections(machineId: string): boolean
  onMessage<T extends LinkedMessageType>(type: T, fn: (machineId: string, msg: LinkedMessageOf<T>) => void): () => void
  onGone(fn: (machineId: string, reason: CloseReason) => void): () => void
  sendPlugin(machineId: string, plugin: string, kind: string, payload: unknown): boolean
  onPlugin(name: string, fn: PluginHandler): () => void
  stop(): void
}

export interface LinksOptions {
  log(scope: string): (e: unknown) => void
  rpcTimeoutMs?: number
  labels?: ProviderLabels
}

type Listener = (machineId: string, msg: never) => void

const retryable = (name: CommandName) => !NON_RETRYABLE.has(name) && name !== 'inbound'

const noUsage: ReadonlyMap<string, Usage | undefined> = new Map()

function providerUsageOf(entries: { provider: string; accountId: string; usage?: Usage | undefined }[]): Map<string, Map<string, Usage | undefined>> {
  const byProvider = new Map<string, Map<string, Usage | undefined>>()
  for (const e of entries) {
    const map = byProvider.get(e.provider) ?? new Map<string, Usage | undefined>()
    map.set(e.accountId, e.usage)
    byProvider.set(e.provider, map)
  }
  return byProvider
}

function keepStatus(link: Link, msg: AgentToHub): void {
  if (msg.type === 'memoryStatus') link.memory = msg.status
  else if (msg.type === 'toolkitStatus') link.toolkit = msg.status
}

class HubLinks implements Links {
  private readonly links = new Map<string, Link>()
  private readonly waiters = new Map<string, { resolve: () => void; reject: (e: Error) => void }[]>()
  private readonly listeners = new Map<string, Set<Listener>>()
  private readonly lastFavorites = new Map<string, MachineFavorite[]>()
  private readonly goneListeners = new Set<(machineId: string, reason: CloseReason) => void>()
  private readonly failure: (e: unknown) => void
  private readonly plugins: PluginRouter
  private readonly labels: ProviderLabels
  private readonly lookup: ProviderLookup
  private stopping = false

  constructor(private readonly options: LinksOptions) {
    this.failure = options.log('links')
    this.labels = options.labels ?? ProviderLabels.memory()
    this.lookup = createProviderLookup(
      (machineId) => this.links.get(machineId)?.providers ?? [],
      (machineId, provider) => this.labels.labelOf(machineId, provider),
    )
    this.plugins = new PluginRouter(this.failure)
  }

  connect(conn: ServerConnection): void {
    const previous = this.links.get(conn.machine.id)
    const link = new Link(conn, this.options.rpcTimeoutMs)
    this.links.set(conn.machine.id, link)
    previous?.dispose()
    this.lastFavorites.set(conn.machine.id, link.favorites)
    this.labels.remember(conn.machine.id, this.lookup.providersOf(conn.machine.id)).catch(this.failure)
    link.track(
      conn.onMessage((msg) => {
        this.receive(link, msg)
      }),
      conn.onClose((reason) => {
        this.lost(link, reason)
      }),
    )
    const waiting = this.waiters.get(conn.machine.id) ?? []
    this.waiters.delete(conn.machine.id)
    for (const waiter of waiting) waiter.resolve()
    this.emit('hello', conn.machine.id, conn.hello)
  }

  isOnline(machineId: string): boolean {
    return this.links.has(machineId)
  }

  whenReady(machineId: string): Promise<void> {
    if (this.links.has(machineId)) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const list = this.waiters.get(machineId) ?? []
      list.push({ resolve, reject })
      this.waiters.set(machineId, list)
    })
  }

  async command<N extends CommandName>(machineId: string, name: N, args: CommandArgs<N>): Promise<CommandResult<N>> {
    const link = this.links.get(machineId)
    if (!link) throw new Error(`machine ${machineId} offline`)
    try {
      return await link.rpc.request(name, args)
    } catch (e) {
      if (!(e instanceof RpcError) || e.kind !== 'timeout' || !retryable(name)) throw e
      const again = this.links.get(machineId)
      if (again !== link) throw e
      return again.rpc.request(name, args)
    }
  }

  hookReply(machineId: string, hookId: string, response: Record<string, unknown>): boolean {
    const link = this.links.get(machineId)
    if (!link) return false
    return link.conn.send({ type: 'hookReply', hookId, response })
  }

  trustReply(machineId: string, requestId: string, trust: boolean): boolean {
    const link = this.links.get(machineId)
    if (!link) return false
    return link.conn.send({ type: 'trustReply', requestId, trust })
  }

  syncReply(machineId: string, reply: Omit<SyncReply, 'type'>): boolean {
    const link = this.links.get(machineId)
    if (!link) return false
    return link.conn.send({ type: 'syncReply', ...reply })
  }

  alarmReply(machineId: string, reply: Omit<AlarmReply, 'type'>): boolean {
    const link = this.links.get(machineId)
    if (!link) return false
    return link.conn.send({ type: 'alarmReply', ...reply } as AlarmReply)
  }

  jobTicketReply(machineId: string, reply: Omit<JobTicketReply, 'type'>): boolean {
    const link = this.links.get(machineId)
    if (!link) return false
    return link.conn.send({ type: 'jobTicketReply', ...reply } as JobTicketReply)
  }

  transcriptOffsets(machineId: string, offsets: TranscriptOffsets['offsets']): boolean {
    const link = this.links.get(machineId)
    if (!link) return false
    return link.conn.send({ type: 'transcriptOffsets', offsets })
  }

  accounts(machineId: string, provider: string): ProviderAccount[] {
    const link = this.links.get(machineId)
    if (!link) return []
    return provider === DEFAULT_PROVIDER ? link.accounts : link.providerAccounts.filter((a) => a.provider === provider)
  }

  usage(machineId: string, provider: string): ReadonlyMap<string, Usage | undefined> {
    const link = this.links.get(machineId)
    if (!link) return noUsage
    return provider === DEFAULT_PROVIDER ? link.usage : (link.providerUsage.get(provider) ?? noUsage)
  }

  usageMissing(machineId: string, provider: string, accountId: string): boolean {
    return this.links.get(machineId)?.usageMissing.has(`${provider}/${accountId}`) ?? false
  }

  favorites(machineId: string): MachineFavorite[] {
    return this.links.get(machineId)?.favorites ?? this.lastFavorites.get(machineId) ?? []
  }

  providersOf(machineId: string): ProviderInfo[] {
    return this.lookup.providersOf(machineId)
  }

  ownAgentsOf(machineId: string): OwnAgent[] | undefined {
    return this.links.get(machineId)?.ownAgents
  }

  installableOf(machineId: string): InstallableProvider[] {
    return this.links.get(machineId)?.installable ?? []
  }

  memorySettings(machineId: string, settings: MemorySettings | null): boolean {
    const link = this.links.get(machineId)
    if (link?.conn.hello.memory !== true) return false
    return link.conn.send({ type: 'memorySettings', settings })
  }

  supportsMemory(machineId: string): boolean {
    return this.links.get(machineId)?.conn.hello.memory === true
  }

  memoryOf(machineId: string): MemoryStatus | undefined {
    return this.links.get(machineId)?.memory
  }

  toolkitSettings(machineId: string, settings: ToolkitSettings): boolean {
    const link = this.links.get(machineId)
    if (link?.conn.hello.toolkit !== true) return false
    return link.conn.send({ type: 'toolkitSettings', settings })
  }

  supportsToolkit(machineId: string): boolean {
    return this.links.get(machineId)?.conn.hello.toolkit === true
  }

  supportsToolkitPlugins(machineId: string): boolean {
    return this.links.get(machineId)?.conn.hello.toolkitPlugins === true
  }

  toolkitOf(machineId: string): ToolkitStatus | undefined {
    return this.links.get(machineId)?.toolkit
  }

  supportsConnections(machineId: string): boolean {
    return this.links.get(machineId)?.conn.hello.connections === true
  }

  supportsHubConnections(machineId: string): boolean {
    const hello = this.links.get(machineId)?.conn.hello
    return hello?.hubConnections === true && hello.toolkit === true
  }

  connectionKindsOf(machineId: string): string[] | undefined {
    return this.links.get(machineId)?.conn.hello.connectionKinds
  }

  providerLabelsOf(machineId: string): Record<string, string> {
    return this.labels.labelsOf(machineId)
  }

  capabilitiesOf(machineId: string, provider: string): ProviderCapabilities {
    return this.lookup.capabilitiesOf(machineId, provider)
  }

  canLaunch(machineId: string, provider: string): boolean {
    return this.lookup.canLaunch(machineId, provider)
  }

  providerLabel(machineId: string, provider: string): string {
    return this.lookup.providerLabel(machineId, provider)
  }

  onMessage<T extends LinkedMessageType>(type: T, fn: (machineId: string, msg: LinkedMessageOf<T>) => void): () => void {
    const set = this.listeners.get(type) ?? new Set<Listener>()
    set.add(fn)
    this.listeners.set(type, set)
    return () => {
      set.delete(fn)
    }
  }

  onGone(fn: (machineId: string, reason: CloseReason) => void): () => void {
    this.goneListeners.add(fn)
    return () => {
      this.goneListeners.delete(fn)
    }
  }

  sendPlugin(machineId: string, plugin: string, kind: string, payload: unknown): boolean {
    const link = this.links.get(machineId)
    const envelope = pluginEnvelope(plugin, kind, payload)
    if (!link || !envelope) return false
    return link.conn.send(envelope)
  }

  onPlugin(name: string, fn: PluginHandler): () => void {
    return this.plugins.on(name, fn)
  }

  stop(): void {
    this.stopping = true
    for (const link of [...this.links.values()]) link.dispose()
    this.links.clear()
    const waiting = [...this.waiters.values()].flat()
    this.waiters.clear()
    for (const waiter of waiting) waiter.reject(new Error('links stopped'))
  }

  private emit(type: string, machineId: string, msg: unknown): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      try {
        fn(machineId, msg as never)
      } catch (e) {
        this.failure(e)
      }
    }
  }

  private providersChanged(link: Link, providers: ProviderInfo[], installable: InstallableProvider[]): void {
    link.providers = providers
    link.installable = installable
    this.labels.remember(link.machineId, this.lookup.providersOf(link.machineId)).catch(this.failure)
  }

  private receive(link: Link, msg: AgentToHub): void {
    if (this.links.get(link.machineId) !== link) return
    switch (msg.type) {
      case 'result':
      case 'ping':
      case 'pong':
      case 'hello':
        return
      case 'plugin':
        this.plugins.dispatch(link.machineId, msg.plugin, msg.kind, msg.payload)
        return
      case 'accounts':
        link.takeAccounts(msg)
        if (msg.providers !== undefined) this.providersChanged(link, msg.providers, msg.installable ?? [])
        break
      case 'favorites':
        link.favorites = msg.favorites
        this.lastFavorites.set(link.machineId, msg.favorites)
        break
      case 'usage':
        link.usage = new Map(msg.entries.map((e) => [e.accountId, e.usage]))
        link.providerUsage = providerUsageOf(msg.providerEntries ?? [])
        link.usageMissing = new Set([
          ...msg.entries.filter((e) => e.missing === true).map((e) => `${DEFAULT_PROVIDER}/${e.accountId}`),
          ...(msg.providerEntries ?? []).filter((e) => e.missing === true).map((e) => `${e.provider}/${e.accountId}`),
        ])
        break
      default:
        keepStatus(link, msg)
    }
    this.emit(msg.type, link.machineId, msg)
  }

  private lost(link: Link, reason: CloseReason): void {
    if (this.stopping || this.links.get(link.machineId) !== link) return
    this.links.delete(link.machineId)
    link.dispose()
    for (const fn of [...this.goneListeners]) {
      try {
        fn(link.machineId, reason)
      } catch (e) {
        this.failure(e)
      }
    }
  }
}

export function createLinks(options: LinksOptions): Links {
  return new HubLinks(options)
}
