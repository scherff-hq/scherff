import { randomUUID } from 'node:crypto'
import {
  MAX_MIRROR_EVENTS,
  PROTOCOL_VERSION,
  serveCommands,
  type AgentSide,
  type AgentToHub,
  type Hello,
  type InstallableProvider,
  type AlarmOp,
  type AlarmOutcome,
  type HookEvent,
  type HubToAgent,
  type MemoryStatus,
  type ToolkitStatus,
  type MirrorEvent,
  type PermissionRequest,
  type ProviderAccount,
  type ProviderInfo,
  type Recap,
  type SessionInfo,
  type SyncApiReply,
} from '@scherff/protocol'
import { RemoteCache } from '../git/run-git'
import { isSubagentEvent } from '../sessions/hook-status'
import { realClock, type Clock } from '../util/clock'
import { AccountService } from './accounts'
import { commandTable, guarded, subagentsOf, transcriptPathOf, type Services } from './commands'
import type { CoreContext } from './context'
import type { AgentCoreDeps, SyncPick, UsageEntry } from './deps'
import { FileService } from './files'
import { MAX_BATCH_BYTES, byteSize, chunkItems, fitMirrorEvent, helloSessions } from './fit'
import { CwdGuard } from './guard'
import { HandoffService } from './handoff'
import { HookRelay } from './hooks'
import { CLAUDE_PROVIDER, connectionsHello } from './providers'
import { RepoAdder } from './repo-add'
import { Rollover } from './rollover'
import type { RolloverConfig } from './rollover-text'
import { SubagentRollover } from './subagent-rollover'
import { AlarmRequests } from './alarms'
import { SyncService } from './sync'
import { reportCost } from './cost-report'
import { TranscriptStreams } from './transcripts'
import { TrustRequests } from './trust'
import type { FileResult, HandoffResult } from '../local/results'

type UsageMessage = Extract<AgentToHub, { type: 'usage' }>

function usageMessage(all: UsageEntry[]): UsageMessage {
  const entries: UsageMessage['entries'] = []
  const providerEntries: NonNullable<UsageMessage['providerEntries']> = []
  for (const { provider, ...rest } of all) {
    if (provider === undefined) entries.push(rest)
    else providerEntries.push({ provider, ...rest })
  }
  return providerEntries.length === 0 ? { type: 'usage', entries } : { type: 'usage', entries, providerEntries }
}

export class AgentCore {
  private transport: AgentSide | undefined
  private unsubscribe: (() => void)[] = []
  private usage: UsageEntry[] | undefined
  private readonly clock: Clock
  private readonly newId: () => string
  private readonly budget: number
  private readonly remotes: RemoteCache | undefined
  private readonly hooks: HookRelay
  private readonly transcripts: TranscriptStreams
  private readonly sync: SyncService
  private readonly alarms: AlarmRequests
  private readonly trusts: TrustRequests
  private readonly files: FileService
  private readonly accounts: AccountService
  private readonly rollover: Rollover
  private readonly subagentRollover: SubagentRollover
  private readonly services: Services
  private readonly memoryNoted = new Set<string>()

  constructor(private readonly deps: AgentCoreDeps) {
    this.clock = deps.clock ?? realClock
    this.newId = deps.newId ?? randomUUID
    this.budget = deps.maxBatchBytes ?? MAX_BATCH_BYTES
    const ctx: CoreContext = {
      deps,
      clock: this.clock,
      budget: this.budget,
      newId: () => this.newId(),
      send: (msg) => this.send(msg),
      isOpen: () => this.transport?.open === true,
      failed: (e) => deps.onError?.(e),
    }
    if (deps.handoff)
      this.remotes = new RemoteCache(deps.handoff.git, (cwd) => {
        this.remoteResolved(cwd)
      })
    const guard = new CwdGuard(ctx, this.remotes)
    this.hooks = new HookRelay(ctx)
    this.transcripts = new TranscriptStreams(ctx, (sessionId) => {
      reportCost(ctx, sessionId, (s) => this.withRemote(s))
    })
    this.sync = new SyncService(ctx, guard)
    this.alarms = new AlarmRequests(ctx, deps.alarmReplyTimeoutMs)
    this.trusts = new TrustRequests(ctx)
    this.files = new FileService(ctx)
    this.accounts = new AccountService(ctx)
    this.rollover = new Rollover(ctx, (tag) => subagentsOf(ctx, this.transcripts, tag)?.runningCount ?? 0)
    this.subagentRollover = new SubagentRollover(ctx, this.rollover, (tag) => transcriptPathOf(ctx, this.transcripts, tag))
    const repoAdd = new RepoAdder(
      ctx,
      () => this.sync.git('repoAdd'),
      () => this.announceFavorites(),
    )
    this.services = {
      ctx,
      guard,
      hooks: this.hooks,
      transcripts: this.transcripts,
      sync: this.sync,
      repoAdd,
      handoff: new HandoffService(ctx, guard),
      files: this.files,
      accounts: this.accounts,
      rollover: this.rollover,
    }
  }

  attach(transport: AgentSide): void {
    this.detach()
    this.transport = transport
    this.unsubscribe = [
      transport.onMessage((msg) => {
        this.receive(msg)
      }),
      serveCommands(transport, guarded(commandTable(this.services))),
      transport.onClose(() => {
        this.dropLink()
      }),
    ]
  }

  detach(): void {
    this.unsubscribe.forEach((u) => {
      u()
    })
    this.unsubscribe = []
    this.transport = undefined
    this.dropLink()
  }

  private claudeProvider(): ProviderInfo {
    const rollover = this.deps.rollover !== undefined && this.deps.scherffHome !== undefined
    return { ...CLAUDE_PROVIDER, capabilities: { ...CLAUDE_PROVIDER.capabilities, rollover } }
  }

  hello(): Hello {
    return {
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      machineId: this.deps.machineId,
      name: this.deps.name,
      version: this.deps.version,
      sessions: helloSessions(this.deps.sessions()).map((s) => this.withRemote(s)),
      providers: this.providers(),
      accounts: this.accounts.list(),
      ...this.providerAccountsField(),
      ...this.installableField(),
      favorites: this.deps.favorites(),
      permissions: this.hooks.open(),
      ...(this.deps.onMemorySettings ? { memory: true as const } : {}),
      ...(this.deps.toolkit ? { toolkit: true as const } : {}),
      ...(this.deps.connections ? connectionsHello() : {}),
    }
  }

  setRollover(cfg: RolloverConfig | undefined): void {
    const was = this.deps.rollover !== undefined
    if (cfg === undefined) delete this.deps.rollover
    else this.deps.rollover = cfg
    if (was !== (cfg !== undefined)) this.onProvidersChanged()
  }

  private providers(): ProviderInfo[] {
    return [this.claudeProvider(), ...(this.deps.acp?.providers() ?? [])]
  }

  private installableField(): { installable?: InstallableProvider[] } {
    const installable = this.deps.providerInstaller?.installable()
    return installable === undefined ? {} : { installable }
  }

  announce(): boolean {
    const sent = this.send(this.hello())
    this.onOpen()
    return sent
  }

  onOpen(): void {
    if (this.usage) this.send(usageMessage(this.usage))
    if (this.deps.memory) this.send({ type: 'memoryStatus', status: this.deps.memory.status() })
    const url = this.deps.logins.loginUrl
    if (url !== undefined) this.send({ type: 'login', event: { kind: 'url', url } })
    this.deps.providerLogins?.resendAll()
  }

  onToolkitStatus(status: ToolkitStatus): boolean {
    return this.send({ type: 'toolkitStatus', status })
  }

  onMemoryStatus(status: MemoryStatus): boolean {
    return this.send({ type: 'memoryStatus', status })
  }

  onUsage(entries: UsageEntry[]): void {
    this.usage = entries
    this.send(usageMessage(entries))
  }

  private providerAccountsField(): { providerAccounts?: ProviderAccount[] } {
    const providerAccounts = this.deps.providerAccounts?.()
    return providerAccounts === undefined ? {} : { providerAccounts }
  }

  onAccountsChanged(): void {
    this.deps.memory?.accountsChanged()
    this.deps.toolkit?.accountsChanged()
    this.accounts.changed()
  }

  onProvidersChanged(): void {
    this.deps.memory?.accountsChanged()
    this.deps.toolkit?.accountsChanged()
    this.send({
      type: 'accounts',
      accounts: this.accounts.list(),
      ...this.providerAccountsField(),
      providers: this.providers(),
      installable: this.deps.providerInstaller?.installable() ?? [],
    })
    try {
      this.deps.onAccountsChanged?.()
    } catch (e) {
      this.deps.onError?.(e)
    }
  }

  announceFavorites(): boolean {
    return this.send({ type: 'favorites', favorites: this.deps.favorites() })
  }

  async onHook(ev: HookEvent, recap?: Recap): Promise<object> {
    this.hooks.closePermissions(ev)
    const main = !isSubagentEvent(ev)
    const note = main ? this.mainEvent(ev) : undefined
    const found = this.deps.sessions().find((s) => s.tag === ev.tag)
    const session = found && this.withRemote(found)
    const forwarded = await this.hooks.forward(ev, session, this.hooks.recapFor(ev, session, recap))
    if (main && ev.hook_event_name === 'Stop') this.rollover.instruct(ev.tag, found)
    if (!main) this.subagentRollover.check(ev.tag)
    return this.withMemoryNote(ev, forwarded, note)
  }

  private mainEvent(ev: HookEvent): string | undefined {
    if (ev.transcript_path) this.transcripts.track(ev.session_id, ev.transcript_path)
    if (ev.hook_event_name === 'Stop' || ev.hook_event_name === 'StopFailure') {
      this.deps.memory?.turnEnded()
      this.flushMirror(ev.tag)
      this.transcripts.pump(ev.session_id)
    }
    if (ev.hook_event_name === 'SessionEnd') this.transcripts.untrack(ev.session_id)
    return ev.hook_event_name === 'SessionStart' ? this.deps.memory?.sessionStart() : undefined
  }

  private withMemoryNote(ev: HookEvent, forwarded: object, note: string | undefined): object {
    if (ev.hook_event_name !== 'SessionStart' || isSubagentEvent(ev)) return forwarded
    if (note === undefined) {
      this.memoryNoted.delete(ev.tag)
      return forwarded
    }
    if (this.deps.acp?.owns(ev.tag) === true) {
      if (this.memoryNoted.has(ev.tag)) return forwarded
      this.memoryNoted.add(ev.tag)
      try {
        this.deps.acp.inbound(ev.tag, note)
      } catch (e) {
        this.deps.onError?.(e)
      }
      return forwarded
    }
    return { ...forwarded, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: note } }
  }

  onHandoff(tag: string, notePath: string): Promise<HandoffResult> {
    return this.rollover.handoff(tag, notePath)
  }

  onHandoffNote(tag: string, note: string): Promise<HandoffResult> {
    return this.rollover.handoffNote(tag, note)
  }

  onPermissionRequest(tag: string, req: PermissionRequest): void {
    this.hooks.addPermission(tag, req)
  }

  onBridgeChange(s: SessionInfo): void {
    const info = this.withRemote(s)
    if (!s.connected) this.hooks.dropTag(s.tag)
    if (!s.connected && s.sessionId) this.transcripts.untrack(s.sessionId)
    const expected = this.deps.isExpected?.(s.tag) === true
    this.send({ type: 'sessionEvent', event: expected ? { kind: 'bridge', session: info, expected } : { kind: 'bridge', session: info } })
    if (!s.connected) this.accounts.sessionGone(s.tag)
    if (!s.connected) this.subagentRollover.forget(s.tag)
    if (!s.connected && s.provider !== CLAUDE_PROVIDER.id) this.rollover.forget(s.tag)
  }

  onMirror(tag: string, events: MirrorEvent[]): void {
    if (events.length === 0) return
    if (events.some((e) => e.kind === 'too_long')) this.deps.markIdle(tag)
    const base = byteSize({ type: 'mirror', tag, events: [] })
    const fitted = events.map((e) => fitMirrorEvent(e, this.budget - base))
    for (const chunk of chunkItems(fitted, MAX_MIRROR_EVENTS, this.budget, base)) this.send({ type: 'mirror', tag, events: chunk })
  }

  onTranscriptLines(sessionId: string, offset: number, lines: string[], reset = false): boolean {
    return this.transcripts.lines(sessionId, offset, lines, reset)
  }

  trackTranscript(sessionId: string, path: string): void {
    this.transcripts.track(sessionId, path)
  }

  untrackTranscript(sessionId: string): void {
    this.transcripts.untrack(sessionId)
  }

  pumpTranscripts(): void {
    this.transcripts.pumpAll()
  }

  pumpTranscript(sessionId: string, reads?: number): boolean {
    return this.transcripts.pump(sessionId, reads)
  }

  transcriptOffset(sessionId: string): number | undefined {
    return this.transcripts.offset(sessionId)
  }

  terminalSync(cwd: string, pick?: SyncPick): Promise<SyncApiReply> {
    return this.sync.terminalSync(cwd, pick)
  }

  cancelTerminalSync(cwd: string): Promise<void> {
    return this.sync.cancelTerminalSync(cwd)
  }

  requestSync(cwd: string, timeoutMs?: number, extra?: Partial<SyncPick> & { remote?: string }): Promise<SyncApiReply> {
    return this.sync.requestSync(cwd, timeoutMs, extra)
  }

  onAlarm(tag: string, op: AlarmOp): Promise<AlarmOutcome> {
    return this.alarms.request(tag, op)
  }

  requestTrust(cwd: string, signal: AbortSignal): Promise<boolean | undefined> {
    return this.trusts.request(cwd, signal)
  }

  offerFile(tag: string, path: string, caption?: string): Promise<FileResult> {
    return this.files.offer(tag, path, caption)
  }

  jobMessage(msg: AgentToHub): boolean {
    return this.send(msg)
  }

  termMessage(msg: AgentToHub): boolean {
    return this.send(msg)
  }

  providerLoginMessage(msg: AgentToHub): boolean {
    return this.send(msg)
  }

  private withRemote(s: SessionInfo): SessionInfo {
    const remote = this.remotes?.get(s.cwd)
    return remote === undefined ? s : { ...s, remote }
  }

  private remoteResolved(cwd: string): void {
    for (const s of this.deps.sessions()) if (s.cwd === cwd && s.connected) this.onBridgeChange(s)
  }

  private flushMirror(tag: string): void {
    try {
      this.onMirror(tag, this.deps.drainMirror?.(tag) ?? [])
    } catch (e) {
      this.deps.onError?.(e)
    }
  }

  private dropLink(): void {
    this.deps.term?.closeAll()
    this.deps.activity?.closeAll()
    this.hooks.release()
    this.sync.release()
    this.alarms.release()
    this.trusts.release()
    this.transcripts.forgetOffsets()
  }

  private receive(msg: HubToAgent): void {
    switch (msg.type) {
      case 'hookReply':
        this.hooks.settle(msg.hookId, msg.response ?? {})
        return
      case 'syncReply':
        this.sync.settle(msg.requestId, { ...(msg.notices ? { notices: msg.notices } : {}), ...(msg.choice ? { choice: msg.choice } : {}) })
        return
      case 'alarmReply':
        this.alarms.settle(msg)
        return
      case 'trustReply':
        this.trusts.settle(msg.requestId, msg.trust)
        return
      case 'transcriptOffsets':
        this.transcripts.applyOffsets(msg.offsets)
        return
      case 'memorySettings':
        this.deps.onMemorySettings?.(msg.settings)
        return
      case 'toolkitSettings':
        this.deps.toolkit?.apply(msg.settings)
        return
      default:
        return
    }
  }

  private send(msg: AgentToHub): boolean {
    const t = this.transport
    if (!t?.open) return false
    try {
      return t.send(msg)
    } catch (e) {
      this.deps.onError?.(e)
      return false
    }
  }
}
