import type { PastSession } from '@scherff/protocol'
import type { AcpEntry, AgentState } from '../state/agent-state'
import type { Clock } from '../util/clock'

export type { AcpEntry }

const DAY_MS = 24 * 60 * 60 * 1000

export interface StoredSession {
  tag: string
  entry: AcpEntry
}

export class AcpStore {
  constructor(
    private readonly state: AgentState,
    private readonly clock: Clock,
    private readonly keepDays: number | null,
  ) {}

  all(): Record<string, AcpEntry> {
    return this.state.load().acp
  }

  get(tag: string): AcpEntry | undefined {
    return this.all()[tag]
  }

  record(tag: string, entry: AcpEntry): void {
    this.state.update((data) => {
      data.acp[tag] = entry
    })
  }

  touch(tag: string, title: string | undefined, at: number): void {
    const entry = this.get(tag)
    if (entry === undefined) return
    this.record(tag, { ...entry, updatedAt: at, title: entry.title === '' && title !== undefined ? title : entry.title })
  }

  setLive(tag: string, live: boolean): void {
    const entry = this.get(tag)
    if (entry === undefined || entry.live === live) return
    this.record(tag, { ...entry, live })
  }

  setAccount(tag: string, account: string): void {
    const entry = this.get(tag)
    if (entry === undefined || entry.account === account) return
    this.record(tag, { ...entry, account })
  }

  setModel(tag: string, model: string | undefined): void {
    const entry = this.get(tag)
    if (entry === undefined || entry.model === model) return
    const next = { ...entry }
    if (model === undefined) delete next.model
    else next.model = model
    this.record(tag, next)
  }

  bySessionId(provider: string, acpSessionId: string): StoredSession | undefined {
    return this.list().find((s) => s.entry.provider === provider && s.entry.acpSessionId === acpSessionId)
  }

  liveEntries(): [string, AcpEntry][] {
    return Object.entries(this.all()).filter(([, entry]) => entry.live)
  }

  past(provider: string, cwd: string, limit?: number): PastSession[] {
    const found = this.list()
      .filter((s) => s.entry.provider === provider && s.entry.cwd === cwd)
      .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt)
      .map((s) => ({ sessionId: s.entry.acpSessionId, cwd: s.entry.cwd, title: s.entry.title, mtime: s.entry.updatedAt }))
    return limit === undefined ? found : found.slice(0, limit)
  }

  prune(): void {
    if (this.keepDays === null) return
    const cutoff = this.clock.now() - this.keepDays * DAY_MS
    const stale = this.list().filter((s) => !s.entry.live && s.entry.updatedAt < cutoff)
    if (stale.length === 0) return
    this.state.update((data) => {
      for (const s of stale) Reflect.deleteProperty(data.acp, s.tag)
    })
  }

  private list(): StoredSession[] {
    return Object.entries(this.all()).map(([tag, entry]) => ({ tag, entry }))
  }
}
