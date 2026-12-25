import type { HookEvent, MirrorEvent, PastSession, PermissionRequest, ProviderInfo, ProviderModel, Recap } from '@scherff/protocol'
import type { AgentConfig, ProviderConfig } from '../config/agent-config'
import type { AgentAcp } from '../core/deps'
import { DEFAULT_ACCOUNT_ID } from '../accounts/default-account'
import type { SessionTable } from '../sessions/session-table'
import { conversationTitle } from '../transcript/resume-index'
import type { Clock } from '../util/clock'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import { within } from '../util/within'
import type { ActivityLog } from './activity-log'
import type { SessionHost } from './host'
import { deadlineFailure, openAcp, type McpLaunch } from './open'
import { restoreLive } from './resume'
import { AcpSession } from './session'
import type { AcpEntry, AcpStore } from './store'
import type { SpawnChild } from './types'

interface AcpSink {
  hook(ev: HookEvent, recap: Recap | undefined): void
  bridge(tag: string): void
  mirror(tag: string, events: MirrorEvent[]): void
  permission(tag: string, request: PermissionRequest): void
}

export interface AcpSessionsOptions {
  providers: readonly ProviderConfig[]
  acp: AgentConfig['acp']
  machine: string
  version: string
  table: SessionTable
  store: AcpStore
  clock: Clock
  spawn: SpawnChild
  sink: AcpSink
  inboxDir?: string
  accountEnv?: (provider: string, accountId: string) => Promise<Record<string, string>>
  mcp?: (tag: string) => McpLaunch
  rollover?: boolean
  models?: (provider: string, accountId: string, models: ProviderModel[]) => void
  newId: () => string
  log: (line: string) => void
}

interface OpenTarget {
  tag: string
  cwd: string
  name?: string | undefined
  title?: string | undefined
  account: string
  model?: string | undefined
  prepared?: Prepared
}

interface Prepared {
  env: Record<string, string> | undefined
  deadlineMs: number
}

export class AcpSessions implements AgentAcp {
  private readonly live = new Map<string, AcpSession>()
  private readonly reserved = new Map<string, number>()
  private readonly opening = new Map<AbortController, Promise<void>>()
  private stopping = false
  private rolloverOn: boolean
  private readonly host: SessionHost

  constructor(private readonly options: AcpSessionsOptions) {
    this.rolloverOn = options.rollover === true
    const { table, sink, acp, clock, machine } = options
    this.host = {
      clock,
      machine,
      flushMs: acp.flushMs,
      killMs: acp.killMs,
      inboxDir: options.inboxDir,
      newId: options.newId,
      log: options.log,
      hook: (tag, name, fields, recap) => {
        const info = table.get(tag)
        const ev: HookEvent = {
          tag,
          hook_event_name: name,
          session_id: this.live.get(tag)?.sessionId ?? info?.sessionId ?? tag,
          cwd: info?.cwd ?? '',
          ...fields,
        }
        if (table.applyHook(ev) === undefined) return
        this.persistTurn(ev)
        sink.hook(ev, recap)
      },
      mirror: (tag, events) => {
        sink.mirror(tag, events)
      },
      permission: (tag, request) => {
        sink.permission(tag, request)
      },
      context: (tag, used, size) => {
        table.setContext(tag, used, size)
      },
      gone: (tag) => {
        this.live.delete(tag)
        table.onBridgeGone(tag)
        sink.bridge(tag)
      },
    }
  }

  setRollover(on: boolean): void {
    this.rolloverOn = on
  }

  providers(): ProviderInfo[] {
    return this.options.providers.map((p) => ({
      id: p.id,
      label: p.label,
      capabilities: {
        accounts: p.accounts !== undefined,
        usage: p.usage !== undefined,
        context: true,
        handoff: false,
        rollover: this.rolloverOn,
        compact: false,
        terminal: false,
        activity: true,
        resume: p.resume,
        pastSessions: p.resume,
        subagents: false,
        login: p.login !== undefined,
      },
    }))
  }

  has(provider: string): boolean {
    return this.configOf(provider) !== undefined
  }

  owns(tag: string): boolean {
    return this.live.has(tag)
  }

  activityOf(tag: string): ActivityLog | undefined {
    return this.live.get(tag)?.activity
  }

  async start(provider: string, cwd: string, name?: string, accountId?: string, model?: string): Promise<string> {
    const config = this.configOf(provider)
    if (config === undefined) throw new AgentFailure('provider_unknown', { provider })
    const tag = this.options.newId()
    await this.open(config, { tag, cwd, name, account: accountId ?? DEFAULT_ACCOUNT_ID, model }, undefined)
    return tag
  }

  async resume(provider: string, cwd: string, sessionId: string, name?: string, accountId?: string): Promise<void> {
    const { config, found } = this.lookup(provider, cwd, sessionId)
    if (this.live.has(found.tag)) throw new AgentFailure('session_open', { session: sessionId })
    this.requireResume(config)
    await this.reopen(config, found.tag, found.entry, name, accountId)
  }

  async switchAccount(provider: string, cwd: string, sessionId: string, accountId: string): Promise<void> {
    const { config, found } = this.lookup(provider, cwd, sessionId)
    this.requireResume(config)
    const prepared = await this.prepare(config, accountId, true)
    await this.end(found.tag)
    await this.reopen(config, found.tag, found.entry, undefined, accountId, prepared)
  }

  private lookup(provider: string, cwd: string, sessionId: string): { config: ProviderConfig; found: { tag: string; entry: AcpEntry } } {
    const config = this.configOf(provider)
    if (config === undefined) throw new AgentFailure('provider_unknown', { provider })
    const found = this.options.store.bySessionId(provider, sessionId)
    if (found?.entry.cwd !== cwd) throw this.resumeFailed(config, 'unknown session')
    return { config, found }
  }

  private requireResume(config: ProviderConfig): void {
    if (!config.resume) throw this.resumeFailed(config, 'the provider cannot resume sessions')
  }

  async restore(): Promise<void> {
    await restoreLive({
      store: this.options.store,
      configOf: (provider) => this.configOf(provider),
      reopen: (config, tag, entry) => this.reopen(config, tag, entry),
      ended: (tag, entry, detail) => {
        if (this.stopping) return
        this.endedAtRestore(tag, entry, detail)
      },
    })
  }

  past(provider: string, cwd: string, limit?: number): PastSession[] {
    if (this.configOf(provider)?.resume !== true) return []
    this.options.store.prune()
    return this.options.store.past(provider, cwd, limit)
  }

  inbound(tag: string, text: string): void {
    this.session(tag).inbound(text)
  }

  async setModel(tag: string, model: string): Promise<void> {
    await this.session(tag).setModel(model)
    this.options.store.setModel(tag, model)
    this.options.table.setModel(tag, model)
    this.options.sink.bridge(tag)
  }

  modelOf(tag: string): string | undefined {
    return this.options.store.get(tag)?.model
  }

  verdict(tag: string, requestId: string, behavior: 'allow' | 'deny', optionId: string | undefined): void {
    this.session(tag).verdict(requestId, behavior, optionId)
  }

  async end(tag: string): Promise<boolean> {
    const session = this.live.get(tag)
    if (session === undefined) return false
    this.options.store.setLive(tag, false)
    await session.end()
    return true
  }

  async stopAll(): Promise<void> {
    this.stopping = true
    for (const controller of this.opening.keys()) controller.abort()
    await Promise.allSettled([...this.opening.values()])
    await Promise.all([...this.live.values()].map((s) => s.end()))
  }

  private reopen(config: ProviderConfig, tag: string, entry: AcpEntry, name?: string, accountId?: string, prepared?: Prepared): Promise<void> {
    const account = accountId ?? entry.account ?? DEFAULT_ACCOUNT_ID
    return this.open(
      config,
      { tag, cwd: entry.cwd, name, title: entry.title, account, model: entry.model, ...(prepared === undefined ? {} : { prepared }) },
      entry.acpSessionId,
    )
  }

  private async open(config: ProviderConfig, target: OpenTarget, resumeId: string | undefined): Promise<void> {
    if (this.stopping) throw new AgentFailure('provider_failed', { provider: config.label, machine: this.options.machine }, 'the agent is stopping')
    const controller = new AbortController()
    const run = this.openOne(config, target, resumeId, controller.signal)
    this.opening.set(controller, run)
    try {
      await run
    } finally {
      this.opening.delete(controller)
    }
  }

  private async openOne(config: ProviderConfig, target: OpenTarget, resumeId: string | undefined, signal: AbortSignal): Promise<void> {
    this.reserve(config)
    try {
      const { tag, cwd } = target
      const { env, deadlineMs } = target.prepared ?? (await this.prepare(config, target.account, resumeId !== undefined))
      const opened = await openAcp({
        provider: config,
        machine: this.options.machine,
        cwd,
        version: this.options.version,
        spawn: this.options.spawn,
        killMs: this.options.acp.killMs,
        drainMs: this.options.acp.drainMs,
        maxLineLength: this.options.acp.maxLineLength,
        deadlineMs,
        clock: this.options.clock,
        log: this.options.log,
        signal,
        ...(this.options.mcp === undefined ? {} : { mcp: this.options.mcp(tag) }),
        ...(env === undefined ? {} : { env }),
        ...(target.model === undefined ? {} : { model: target.model }),
        ...(resumeId === undefined ? {} : { resume: { sessionId: resumeId } }),
      })
      const source = resumeId === undefined ? 'startup' : 'resume'
      const session = new AcpSession(this.host, { tag, cwd, provider: config, opened, source })
      this.live.set(tag, session)
      this.remember(tag, config, session, target, resumeId === undefined)
      this.options.store.setModel(tag, opened.picked)
      this.options.models?.(config.id, target.account, opened.models)
      this.options.table.onProcessStart({
        tag,
        provider: config.id,
        cwd,
        sessionId: session.sessionId,
        account: target.account,
        ...(target.name === undefined ? {} : { name: target.name }),
        ...(target.title === undefined ? {} : { conversationTitle: target.title }),
      })
      this.options.sink.bridge(tag)
      session.announce()
    } finally {
      this.release(config)
    }
  }

  private remember(tag: string, config: ProviderConfig, session: AcpSession, target: OpenTarget, fresh: boolean): void {
    const { store, clock } = this.options
    if (fresh) {
      const now = clock.now()
      store.record(tag, {
        provider: config.id,
        acpSessionId: session.sessionId,
        cwd: target.cwd,
        startedAt: now,
        updatedAt: now,
        title: target.name ?? '',
        live: true,
        account: target.account,
      })
    } else {
      store.setLive(tag, true)
      store.setAccount(tag, target.account)
    }
  }

  private endedAtRestore(tag: string, entry: AcpEntry, detail: string): void {
    const { table, sink, store } = this.options
    store.setLive(tag, false)
    table.onProcessStart({
      tag,
      provider: entry.provider,
      cwd: entry.cwd,
      sessionId: entry.acpSessionId,
      conversationTitle: entry.title,
      account: entry.account ?? DEFAULT_ACCOUNT_ID,
    })
    sink.bridge(tag)
    this.host.hook(tag, 'SessionEnd', { reason: 'resume_failed', error: detail })
    this.host.gone(tag)
  }

  private persistTurn(ev: HookEvent): void {
    const { store, clock } = this.options
    if (ev.hook_event_name === 'UserPromptSubmit') {
      const title = ev.prompt === undefined ? undefined : conversationTitle(ev.prompt)
      store.touch(ev.tag, title, clock.now())
    } else if (ev.hook_event_name === 'SessionEnd' && ev.reason === 'provider_exited') store.setLive(ev.tag, false)
  }

  private async prepare(config: ProviderConfig, account: string, resuming: boolean): Promise<Prepared> {
    const { clock, acp, machine } = this.options
    const started = clock.now()
    const limit = { provider: config, machine, deadlineMs: acp.openDeadlineMs }
    const env = await within(clock, acp.openDeadlineMs, this.accountEnv(config, account, resuming), () => deadlineFailure(limit, resuming))
    return { env, deadlineMs: acp.openDeadlineMs - (clock.now() - started) }
  }

  private async accountEnv(config: ProviderConfig, account: string, resuming: boolean): Promise<Record<string, string> | undefined> {
    if (account === DEFAULT_ACCOUNT_ID) return undefined
    const { accountEnv } = this.options
    try {
      if (accountEnv === undefined) throw new Error('accounts are not available')
      return await accountEnv(config.id, account)
    } catch (e) {
      const params = { provider: config.label, machine: this.options.machine }
      throw new AgentFailure(resuming ? 'resume_failed' : 'provider_failed', params, errorText(e), { cause: e })
    }
  }

  private resumeFailed(config: ProviderConfig, detail: string): AgentFailure {
    return new AgentFailure('resume_failed', { provider: config.label, machine: this.options.machine }, detail)
  }

  private session(tag: string): AcpSession {
    const found = this.live.get(tag)
    if (found === undefined) throw new AgentFailure('session_not_connected', { tag })
    return found
  }

  private configOf(provider: string): ProviderConfig | undefined {
    return this.options.providers.find((p) => p.id === provider)
  }

  private reserve(config: ProviderConfig): void {
    const open = [...this.live.values()].filter((s) => s.providerId === config.id).length
    const pending = this.reserved.get(config.id) ?? 0
    const max = config.maxSessions ?? null
    if (max !== null && open + pending >= max) throw new AgentFailure('provider_limit', { provider: config.label, machine: this.options.machine })
    this.reserved.set(config.id, pending + 1)
  }

  private release(config: ProviderConfig): void {
    this.reserved.set(config.id, Math.max(0, (this.reserved.get(config.id) ?? 1) - 1))
  }
}
