import { sessionLead } from '@scherff/protocol'
import type { MachineFavorite, SessionInfo, SessionLead } from '@scherff/protocol'
import type { ProviderCapabilities, Ulid } from '@scherff/sdk'
import type { Records } from '../bus/records'
import { DEFAULT_PROVIDER } from '../providers'
import type { ProviderLookup } from '../providers'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import { Adoptions } from './adoptions'
import type { Adoption, PendingAdoption } from './adoptions'
import { ConversationMap } from './conversation-map'
import { MachineSessions } from './machine-sessions'
import type { RepoActivity } from './machine-sessions'

export interface HubSession extends SessionInfo {
  key: string
  machineId: string
  conversationId?: Ulid
  away?: true
}

export function hubKey(machineId: string, tag: string): string {
  return `${tag}@${machineId}`
}

export type AttachListener = (machineId: string, tag: string, conversationId: Ulid) => void

export interface SessionDirectory {
  readonly providers: ProviderLookup
  upsert(machineId: string, info: SessionInfo): Promise<HubSession>
  settled(): Promise<void>
  onAttached(listener: AttachListener): () => void
  adoptInto(adoption: Adoption): PendingAdoption | undefined
  reconcile(machineId: string, infos: SessionInfo[]): Promise<HubSession[]>
  markGone(machineId: string): HubSession[]
  markBusy(key: string): void
  markIdle(key: string): void
  get(key: string): HubSession | undefined
  list(): HubSession[]
  all(): HubSession[]
  isStale(s: HubSession): boolean
  byConversation(id: Ulid): HubSession | undefined
  bySessionId(sessionId: string): HubSession | undefined
  find(prefix: string): Promise<HubSession | undefined>
  sessionsOf(machineId: string): HubSession[]
  ownerOf(sessionId: string): string | undefined
  accountOf(sessionId: string): string | undefined
  setAccount(sessionId: string, accountId: string): Promise<void>
  markHandedOff(sessionId: string, machineId: string, cwd: string, branch?: string): Promise<void>
  resumeOn(sessionId: string, machineId: string, cwd: string): Promise<boolean>
  repoActivity(remote: string): RepoActivity[]
  remoteAt(machineId: string, cwd: string): string | undefined
  lead(s: HubSession): SessionLead
  capabilities(key: string): ProviderCapabilities
}

export interface SessionDirectoryOptions {
  store: Store
  records: Records
  clock: Clock
  favorites: (machineId: string) => MachineFavorite[]
  providers: ProviderLookup
}

const HUB_OWNED = new Set<string>(['key', 'machineId', 'conversationId'])

class HubDirectory implements SessionDirectory {
  private readonly sessions = new Map<string, HubSession>()
  private readonly map: ConversationMap
  private readonly attached = new Set<AttachListener>()
  private readonly adoptions = new Adoptions()

  constructor(
    private readonly options: SessionDirectoryOptions,
    private readonly owned: MachineSessions,
  ) {
    this.map = new ConversationMap(options.store, options.records)
  }

  get providers(): ProviderLookup {
    return this.options.providers
  }

  private chain: Promise<unknown> = Promise.resolve()

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn)
    this.chain = run.catch(() => undefined)
    return run
  }

  async settled(): Promise<void> {
    await this.chain
  }

  onAttached(listener: AttachListener): () => void {
    this.attached.add(listener)
    return () => {
      this.attached.delete(listener)
    }
  }

  adoptInto(adoption: Adoption): PendingAdoption | undefined {
    return this.adoptions.expect(adoption)
  }

  async upsert(machineId: string, info: SessionInfo): Promise<HubSession> {
    const known = this.sessions.has(hubKey(machineId, info.tag))
    const undecided = known ? undefined : this.adoptions.undecided(machineId, info.cwd, info.provider)
    if (undecided !== undefined) await undecided
    return this.exclusive(() => this.upsertNow(machineId, info))
  }

  private async upsertNow(machineId: string, info: SessionInfo): Promise<HubSession> {
    const key = hubKey(machineId, info.tag)
    const s = this.sessions.get(key) ?? { ...info, key, machineId }
    this.sessions.set(key, s)
    const target = s as unknown as Record<string, unknown>
    for (const k of Object.keys(target)) if (!HUB_OWNED.has(k)) Reflect.deleteProperty(target, k)
    for (const [k, v] of Object.entries(info)) if (v !== undefined) target[k] = v
    const sessionId = s.sessionId
    if (sessionId === undefined) {
      await this.attach(s)
      return s
    }
    if (this.heldElsewhere(sessionId, machineId)) {
      delete s.conversationId
      return s
    }
    const previous = this.owned.owner(sessionId)
    const stored = this.owned.get(sessionId)
    if (s.activeAt === undefined && stored?.machineId === machineId && stored.at !== undefined) s.activeAt = stored.at
    await this.owned.record(machineId, { ...info, sessionId })
    if (previous !== undefined && previous !== machineId) await this.map.move(sessionId, previous, machineId, s.cwd)
    await this.attach(s)
    return s
  }

  reconcile(machineId: string, infos: SessionInfo[]): Promise<HubSession[]> {
    return this.exclusive(async () => {
      const seen = new Set<string>()
      for (const info of infos) seen.add((await this.upsertNow(machineId, info)).key)
      for (const s of this.sessionsOf(machineId)) if (!seen.has(s.key)) this.end(s)
      return this.sessionsOf(machineId)
    })
  }

  markGone(machineId: string): HubSession[] {
    const gone = this.sessionsOf(machineId).filter((s) => s.connected)
    for (const s of gone) {
      this.end(s)
      s.away = true
    }
    return gone
  }

  markBusy(key: string): void {
    const s = this.sessions.get(key)
    if (s === undefined) return
    s.status = 'busy'
    s.lastSeen = this.options.clock.now()
  }

  markIdle(key: string): void {
    const s = this.sessions.get(key)
    if (s?.status !== 'busy') return
    s.status = 'idle'
    s.lastSeen = this.options.clock.now()
  }

  get(key: string): HubSession | undefined {
    return this.sessions.get(key)
  }

  all(): HubSession[] {
    return [...this.sessions.values()]
  }

  list(): HubSession[] {
    return this.all().filter((s) => !this.isStale(s))
  }

  isStale(s: HubSession): boolean {
    return s.sessionId !== undefined && this.heldElsewhere(s.sessionId, s.machineId)
  }

  byConversation(id: Ulid): HubSession | undefined {
    const matches = this.list().filter((s) => s.conversationId === id)
    return matches.find((s) => s.connected) ?? matches[matches.length - 1]
  }

  bySessionId(sessionId: string): HubSession | undefined {
    const matches = this.list().filter((s) => s.sessionId === sessionId)
    const owner = this.owned.owner(sessionId)
    const owns = (s: HubSession) => s.machineId === owner
    return matches.find((s) => s.connected && owns(s)) ?? matches.find((s) => s.connected) ?? matches.find(owns) ?? matches[0]
  }

  async find(prefix: string): Promise<HubSession | undefined> {
    const fresh = this.list().filter((s) => s.sessionId?.startsWith(prefix) === true)
    const live = fresh.filter((s) => s.connected)
    const pool = live.length > 0 ? live : [...fresh].sort((a, b) => b.lastSeen - a.lastSeen)
    const hit = pool.find((s) => s.sessionId !== undefined && s.machineId === this.owned.owner(s.sessionId)) ?? pool[0]
    return hit ?? this.stored(prefix)
  }

  sessionsOf(machineId: string): HubSession[] {
    return this.all().filter((s) => s.machineId === machineId)
  }

  ownerOf(sessionId: string): string | undefined {
    return this.owned.owner(sessionId)
  }

  accountOf(sessionId: string): string | undefined {
    return this.owned.account(sessionId)
  }

  setAccount(sessionId: string, accountId: string): Promise<void> {
    return this.exclusive(() => this.owned.setAccount(sessionId, accountId))
  }

  markHandedOff(sessionId: string, machineId: string, cwd: string, branch?: string): Promise<void> {
    return this.exclusive(async () => {
      const previous = this.owned.owner(sessionId)
      await this.owned.handOffTo(sessionId, machineId, cwd, branch)
      await this.relocate(sessionId, previous, machineId, cwd)
    })
  }

  resumeOn(sessionId: string, machineId: string, cwd: string): Promise<boolean> {
    return this.exclusive(async () => {
      const known = this.owned.get(sessionId)
      if (known?.handedOff !== true || known.machineId === machineId || this.liveOn(sessionId, known.machineId)) return false
      await this.owned.moveTo(sessionId, machineId, cwd)
      await this.relocate(sessionId, known.machineId, machineId, cwd)
      return true
    })
  }

  repoActivity(remote: string): RepoActivity[] {
    return this.owned.repoActivity(remote)
  }

  remoteAt(machineId: string, cwd: string): string | undefined {
    return this.owned.remoteAt(machineId, cwd)
  }

  lead(s: HubSession): SessionLead {
    return sessionLead(s, this.options.favorites(s.machineId))
  }

  capabilities(key: string): ProviderCapabilities {
    const s = this.sessions.get(key)
    return this.options.providers.capabilitiesOf(s?.machineId ?? '', s?.provider ?? '')
  }

  private async attach(s: HubSession): Promise<void> {
    const adopting = s.connected ? this.adoptions.take(s.machineId, s.tag) : undefined
    if (adopting !== undefined) await this.map.adopt(adopting, s)
    const conversation = await this.map.resolve(
      {
        machineId: s.machineId,
        tag: s.tag,
        ...(s.sessionId === undefined ? {} : { sessionId: s.sessionId }),
        cwd: s.cwd,
        provider: s.provider,
        ...this.lead(s),
      },
      s.connected,
    )
    if (conversation === undefined) {
      delete s.conversationId
      return
    }
    s.conversationId = conversation.id
    for (const listener of this.attached) listener(s.machineId, s.tag, conversation.id)
  }

  private async relocate(sessionId: string, from: string | undefined, to: string, cwd: string): Promise<void> {
    const moved = from === undefined ? undefined : await this.map.move(sessionId, from, to, cwd)
    for (const s of this.all()) {
      if (s.sessionId !== sessionId) continue
      if (this.isStale(s) || moved === undefined || s.machineId !== to) delete s.conversationId
      else {
        s.conversationId = moved.id
        await this.options.store.conversations.bindTag(s.machineId, s.tag, moved.id)
      }
    }
  }

  private heldElsewhere(sessionId: string, machineId: string): boolean {
    const known = this.owned.get(sessionId)
    if (known === undefined || known.machineId === machineId) return false
    return known.handedOff || this.liveOn(sessionId, known.machineId)
  }

  private liveOn(sessionId: string, machineId: string): boolean {
    return this.all().some((o) => o.connected && o.sessionId === sessionId && o.machineId === machineId)
  }

  private end(s: HubSession): void {
    s.connected = false
    s.status = 'ended'
    s.lastSeen = this.options.clock.now()
    delete s.away
  }

  private async stored(prefix: string): Promise<HubSession | undefined> {
    const entry = this.owned.all().find((e) => e.sessionId.startsWith(prefix))
    if (entry === undefined) return undefined
    const conversation = await this.options.store.conversations.findBySession(entry.machineId, entry.sessionId)
    return {
      key: hubKey(entry.machineId, entry.sessionId),
      machineId: entry.machineId,
      tag: entry.sessionId,
      provider: conversation?.provider ?? DEFAULT_PROVIDER,
      sessionId: entry.sessionId,
      cwd: entry.cwd,
      status: 'ended',
      connected: false,
      lastSeen: 0,
      ...(entry.branch === undefined ? {} : { branch: entry.branch }),
      ...(conversation === undefined ? {} : { conversationId: conversation.id }),
    }
  }
}

export async function createSessionDirectory(options: SessionDirectoryOptions): Promise<SessionDirectory> {
  return new HubDirectory(options, await MachineSessions.load(options.store.machineSessions))
}
