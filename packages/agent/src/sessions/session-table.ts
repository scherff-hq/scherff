import { join } from 'node:path'
import { ACTIVITY_WRITE_MS } from '@scherff/protocol'
import type { ConnectionKind, HookEvent, SessionInfo } from '@scherff/protocol'
import { DEFAULT_ACCOUNT_ID } from '../accounts/default-account'
import { SessionModels } from '../claude/session-models'
import type { TranscriptCost } from '../cost/transcript-cost'
import { contextUsage } from '../transcript/context'
import { conversationTitle, encodeCwd, firstPromptTitle, hasConversation, hasTurn, transcriptTitle } from '../transcript/resume-index'
import type { AgentState } from '../state/agent-state'
import { realClock, type Clock } from '../util/clock'
import { isSubagentEvent, statusAfterHook } from './hook-status'

export { ACTIVITY_WRITE_MS }

const TITLE_HOOKS = new Set(['SessionStart', 'UserPromptSubmit', 'Stop'])

const isLifecycleOnly = (ev: HookEvent): boolean => ev.hook_event_name === 'SessionEnd' || (ev.hook_event_name === 'SessionStart' && ev.source === 'resume')

export interface SessionHint {
  sessionId?: string
  name?: string
  account?: string
  model?: string
}

export interface BridgeHello {
  tag: string
  cwd: string
  name?: string | undefined
  branch?: string | undefined
  pid?: number | undefined
  account?: string | undefined
  pane?: string | undefined
}

export interface ProcessHello {
  tag: string
  provider: string
  cwd: string
  sessionId: string
  name?: string
  conversationTitle?: string
  account?: string
}

export interface SessionTableOptions {
  state: AgentState
  projectsDir: string
  hint?: (tag: string) => SessionHint | undefined
  contextLimit?: number
  translated?(accountId: string): boolean
  modelContext?(accountId: string, model: string): number | undefined
  clock?: Clock
  cost?: { transcripts: TranscriptCost; apiKind(accountId: string): ConnectionKind | undefined }
}

export class SessionTable {
  readonly models: SessionModels
  private readonly sessions = new Map<string, SessionInfo>()
  private readonly state: AgentState
  private readonly projectsDir: string
  private readonly hint: (tag: string) => SessionHint | undefined
  private readonly limitOverride: number | undefined
  private readonly modelContext: (accountId: string, model: string) => number | undefined
  private readonly translated: (accountId: string) => boolean
  private readonly clock: Clock
  private readonly cost: SessionTableOptions['cost']
  private readonly tags: Record<string, string>
  private readonly cwds: Record<string, string>
  private readonly fullScans = new Map<string, string | null>()
  private readonly guessed = new Set<string>()
  private readonly activityWritten = new Map<string, number>()

  constructor(options: SessionTableOptions) {
    this.state = options.state
    this.models = new SessionModels(options.state)
    this.projectsDir = options.projectsDir
    this.hint = options.hint ?? (() => undefined)
    this.limitOverride = options.contextLimit
    this.modelContext = (accountId, model) => options.modelContext?.(accountId, model)
    this.translated = (accountId) => options.translated?.(accountId) === true
    this.clock = options.clock ?? realClock
    this.cost = options.cost
    const data = this.state.load()
    this.tags = data.tags
    this.cwds = data.cwds
  }

  onBridgeHello(hello: BridgeHello): SessionInfo {
    const existing = this.sessions.get(hello.tag)
    if (existing) return this.reconnect(existing, hello)
    return this.register(hello)
  }

  onProcessStart(hello: ProcessHello): SessionInfo {
    const info: SessionInfo = {
      tag: hello.tag,
      provider: hello.provider,
      cwd: hello.cwd,
      status: 'idle',
      connected: true,
      lastSeen: this.clock.now(),
    }
    if (hello.name !== undefined) info.name = hello.name
    if (hello.account !== undefined) info.account = hello.account
    if (hello.conversationTitle !== undefined && hello.conversationTitle !== '') info.conversationTitle = hello.conversationTitle
    this.restoreActivity(info)
    this.sessions.set(hello.tag, info)
    this.learnSessionId(info, hello.sessionId)
    return info
  }

  setContext(tag: string, used: number, limit: number): void {
    const s = this.sessions.get(tag)
    if (!s) return
    s.contextUsed = used
    s.contextLimit = limit
  }

  setModel(tag: string, model: string): void {
    const s = this.sessions.get(tag)
    if (s) s.model = model
  }

  private reconnect(existing: SessionInfo, hello: BridgeHello): SessionInfo {
    existing.cwd = hello.cwd
    if (hello.pid === undefined) delete existing.pid
    else existing.pid = hello.pid
    if (hello.pane === undefined) delete existing.pane
    else existing.pane = hello.pane
    if (hello.name !== undefined) existing.name = hello.name
    if (hello.branch !== undefined) existing.branch = hello.branch
    if (hello.account !== undefined) {
      existing.account = hello.account
      this.guessed.delete(hello.tag)
    }
    existing.connected = true
    if (existing.status === 'ended') existing.status = 'idle'
    existing.lastSeen = this.clock.now()
    if (existing.sessionId !== undefined && this.cwds[existing.sessionId] !== hello.cwd) {
      this.cwds[existing.sessionId] = hello.cwd
      this.persist()
    }
    if (existing.activeAt === undefined) this.restoreActivity(existing)
    this.refreshFromDisk(existing)
    return existing
  }

  private register(hello: BridgeHello): SessionInfo {
    const hint = this.hint(hello.tag)
    const known = hello.account ?? hint?.account
    const info: SessionInfo = {
      tag: hello.tag,
      provider: 'claude',
      cwd: hello.cwd,
      status: 'idle',
      connected: true,
      lastSeen: this.clock.now(),
      account: known ?? DEFAULT_ACCOUNT_ID,
    }
    if (known === undefined) this.guessed.add(hello.tag)
    const sessionId = this.tags[hello.tag]
    if (sessionId !== undefined) info.sessionId = sessionId
    if (info.sessionId === undefined && hint?.sessionId !== undefined) this.learnSessionId(info, hint.sessionId)
    const label = hello.name ?? hint?.name
    if (label !== undefined) info.name = label
    if (hello.branch !== undefined) info.branch = hello.branch
    if (hello.pid !== undefined) info.pid = hello.pid
    if (hello.pane !== undefined) info.pane = hello.pane
    this.restoreActivity(info)
    this.refreshFromDisk(info)
    this.models.start(info, hint)
    this.sessions.set(hello.tag, info)
    return info
  }

  private refreshFromDisk(s: SessionInfo): void {
    this.recordAccount(s)
    this.titleFromRestored(s)
    this.refreshTranscriptTitle(s)
    this.refreshContext(s, false)
    this.refreshCost(s)
  }

  private restoreActivity(s: SessionInfo): void {
    const stored = this.state.getActivity(s.tag)
    if (stored !== undefined) s.activeAt = stored
  }

  private touch(s: SessionInfo): void {
    const now = this.clock.now()
    s.lastSeen = now
    s.activeAt = now
    const last = this.activityWritten.get(s.tag)
    if (last !== undefined && now - last < ACTIVITY_WRITE_MS) return
    this.activityWritten.set(s.tag, now)
    this.state.setActivity(s.tag, now)
  }

  private titleFromRestored(s: SessionInfo): void {
    if (s.conversationTitle !== undefined || s.sessionId === undefined) return
    const found = firstPromptTitle(this.restoredPath(s.cwd, s.sessionId))
    if (found !== undefined) s.conversationTitle = found
  }

  private restoredPath(cwd: string, sessionId: string): string {
    return join(this.projectsDir, encodeCwd(cwd), `${sessionId}.jsonl`)
  }

  private transcriptOf(s: SessionInfo): string | undefined {
    if (s.transcriptPath) return s.transcriptPath
    return s.sessionId === undefined ? undefined : this.restoredPath(s.cwd, s.sessionId)
  }

  private refreshTranscriptTitle(s: SessionInfo): void {
    const path = this.transcriptOf(s)
    const found = path === undefined ? undefined : transcriptTitle(path, this.fullScans)
    if (found !== undefined) s.transcriptTitle = found
  }

  private refreshContext(s: SessionInfo, grow = true): void {
    const path = this.transcriptOf(s)
    if (path === undefined) return
    const options = this.limitOverride === undefined ? { grow } : { grow, limitOverride: this.limitOverride }
    const usage = contextUsage(path, options)
    if (!usage) return
    if (usage.model) s.model = usage.model
    this.models.seen(s, usage, grow)
    s.contextUsed = usage.used
    const known = s.account === undefined || usage.model === undefined ? undefined : this.modelContext(s.account, usage.model)
    s.contextLimit = known ?? usage.limit
  }

  private refreshCost(s: SessionInfo): void {
    const kind = s.account === undefined ? undefined : this.cost?.apiKind(s.account)
    const path = this.transcriptOf(s)
    if (this.cost === undefined || kind === undefined || path === undefined || s.sessionId === undefined) {
      delete s.cost
      return
    }
    const found = this.cost.transcripts.read(path, this.state.accountSince(s.sessionId) ?? 0, kind)
    if (found === undefined) delete s.cost
    else s.cost = found
  }

  refreshCostOf(tag: string): boolean {
    const s = this.sessions.get(tag)
    if (s === undefined) return false
    const before = s.cost
    this.refreshCost(s)
    return s.cost?.tokens !== before?.tokens || s.cost?.usd !== before?.usd
  }

  hasConversation(s: SessionInfo): boolean {
    const path = this.transcriptOf(s)
    return path !== undefined && hasConversation(path, this.fullScans)
  }

  onBridgeGone(tag: string): void {
    const s = this.sessions.get(tag)
    if (!s) return
    s.connected = false
    s.status = 'ended'
    s.lastSeen = this.clock.now()
  }

  applyHook(ev: HookEvent): SessionInfo | undefined {
    const s = this.sessions.get(ev.tag)
    if (!s || (s.pid !== undefined && ev.pid !== s.pid)) return undefined
    if (!isLifecycleOnly(ev)) this.touch(s)
    if (isSubagentEvent(ev)) return s
    const isStart = ev.hook_event_name === 'SessionStart'
    this.followTranscript(s, ev, isStart)
    if (ev.session_id && (!s.sessionId || (isStart && s.sessionId !== ev.session_id))) this.learnSessionId(s, ev.session_id)
    this.learnTitles(s, ev)
    if (ev.model) s.model = ev.model
    this.refreshGauges(s, ev, isStart)
    const status = this.statusAfter(s, ev)
    if (status !== undefined) s.status = status
    if (status === 'ended') this.forgetEnded(s)
    return s
  }

  private statusAfter(s: SessionInfo, ev: HookEvent): SessionInfo['status'] | undefined {
    const limited = ev.hook_event_name === 'StopFailure' && ev.error === 'rate_limit'
    const status = statusAfterHook(ev, limited && s.account !== undefined && this.translated(s.account))
    return status ?? (limited && s.status === 'idle' ? 'busy' : undefined)
  }

  private refreshGauges(s: SessionInfo, ev: HookEvent, isStart: boolean): void {
    if (ev.hook_event_name === 'Stop') this.refreshContext(s)
    else if (isStart) this.refreshContext(s, false)
    else return
    this.refreshCost(s)
  }

  private followTranscript(s: SessionInfo, ev: HookEvent, isStart: boolean): void {
    if (!ev.transcript_path || !(isStart || !s.transcriptPath)) return
    if (s.transcriptPath !== undefined && s.transcriptPath !== ev.transcript_path) {
      delete s.transcriptTitle
      delete s.contextUsed
      delete s.contextLimit
      delete s.cost
    }
    s.transcriptPath = ev.transcript_path
  }

  private learnTitles(s: SessionInfo, ev: HookEvent): void {
    if (s.conversationTitle === undefined) {
      const fromPrompt = ev.hook_event_name === 'UserPromptSubmit' && ev.prompt ? conversationTitle(ev.prompt) : undefined
      const fromFile = s.transcriptPath ? firstPromptTitle(s.transcriptPath) : undefined
      const found = fromFile ?? fromPrompt
      if (found !== undefined) s.conversationTitle = found
    }
    if (TITLE_HOOKS.has(ev.hook_event_name)) this.refreshTranscriptTitle(s)
  }

  private forgetEnded(s: SessionInfo): void {
    if (this.tags[s.tag] !== undefined) {
      Reflect.deleteProperty(this.tags, s.tag)
      this.persist()
    }
    this.activityWritten.delete(s.tag)
    this.state.clearActivity(s.tag)
  }

  markBusy(tag: string): void {
    const s = this.sessions.get(tag)
    if (!s) return
    s.status = 'busy'
    this.touch(s)
  }

  markIdle(tag: string): void {
    const s = this.sessions.get(tag)
    if (s?.status !== 'busy') return
    s.status = 'idle'
    this.touch(s)
  }

  get(tag: string): SessionInfo | undefined {
    return this.sessions.get(tag)
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()]
  }

  bySessionId(id: string): SessionInfo | undefined {
    const matches = this.list().filter((s) => s.sessionId === id)
    return matches.find((s) => s.connected) ?? matches[0]
  }

  storedCwds(): string[] {
    return Object.values(this.cwds)
  }

  storedTags(): { tag: string; sessionId: string }[] {
    return Object.entries(this.tags).map(([tag, sessionId]) => ({ tag, sessionId }))
  }

  forgetTags(tags: readonly string[]): void {
    if (tags.length === 0) return
    for (const tag of tags) Reflect.deleteProperty(this.tags, tag)
    this.persist()
  }

  hasStoredConversation(sessionId: string): boolean {
    const cwd = this.cwds[sessionId]
    return cwd !== undefined && hasTurn(this.restoredPath(cwd, sessionId))
  }

  storedSession(sessionId: string): { cwd: string } | undefined {
    const cwd = this.cwds[sessionId]
    return cwd === undefined ? undefined : { cwd }
  }

  private recordAccount(s: SessionInfo): void {
    if (s.account === undefined || s.sessionId === undefined) return
    const stored = this.state.accountForSession(s.sessionId)
    if (stored !== undefined && this.guessed.has(s.tag)) {
      s.account = stored
      return
    }
    if (stored !== s.account) this.state.setAccountForSession(s.sessionId, s.account, this.clock.now())
  }

  private learnSessionId(s: SessionInfo, sessionId: string): void {
    if (s.sessionId !== undefined && s.sessionId !== sessionId) {
      delete s.name
      delete s.conversationTitle
      delete s.transcriptTitle
    }
    s.sessionId = sessionId
    if (s.provider !== 'claude') return
    this.tags[s.tag] = sessionId
    this.cwds[sessionId] = s.cwd
    this.persist()
    this.recordAccount(s)
    this.models.learn(s)
  }

  private persist(): void {
    this.state.save({ ...this.state.load(), tags: this.tags, cwds: this.cwds })
  }
}
