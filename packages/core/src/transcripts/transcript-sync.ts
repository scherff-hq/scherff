import { MAX_HELLO_SESSIONS, isSubagentEvent } from '@scherff/protocol'
import type { Hello, SessionEvent, SessionInfo, TranscriptAppend } from '@scherff/protocol'
import type { Links } from '../links/links'
import type { Clock } from '../util/clock'
import { validTranscriptKey } from './transcript-store'
import type { TranscriptStore } from './transcript-store'

export interface TranscriptSyncDeps {
  links: Links
  store: TranscriptStore
  clock: Clock
  log: (scope: string) => (e: unknown) => void
}

export interface Flushed {
  offset: number
  complete: boolean
}

interface LinkState {
  synced: Set<string>
  requested: Map<string, number>
}

export class TranscriptSync {
  private readonly states = new Map<string, LinkState>()
  private readonly full = new Set<string>()
  private readonly failure: (e: unknown) => void

  constructor(private readonly deps: TranscriptSyncDeps) {
    this.failure = deps.log('transcripts')
  }

  attach(): () => void {
    const { links } = this.deps
    const stops = [
      links.onMessage('hello', (machineId, hello) => {
        this.onHello(machineId, hello)
      }),
      links.onMessage('sessionEvent', (machineId, msg) => {
        this.onSessionEvent(machineId, msg.event)
      }),
      links.onMessage('transcriptAppend', (machineId, msg) => {
        this.onAppend(machineId, msg)
      }),
      links.onGone((machineId) => {
        this.states.delete(machineId)
      }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }

  clearFull(): void {
    this.full.clear()
  }

  async flush(machineId: string, sessionId: string): Promise<Flushed> {
    const { store, links } = this.deps
    const from = store.offset(machineId, sessionId)
    if (from === undefined) throw new Error(`invalid transcript ${sessionId}`)
    const data: unknown = await links.command(machineId, 'transcriptResend', { sessionId, fromOffset: from })
    const offset = typeof data === 'object' && data !== null && 'offset' in data ? data.offset : undefined
    if (typeof offset !== 'number') throw new Error(`transcript ${sessionId} not flushed`)
    return { offset, complete: store.offset(machineId, sessionId) === offset }
  }

  private recentlyActive(s: SessionInfo): boolean {
    const { retentionMs } = this.deps.store
    return retentionMs === undefined || s.lastSeen >= this.deps.clock.now() - retentionMs
  }

  private onSessionEvent(machineId: string, event: SessionEvent['event']): void {
    if (event.kind === 'bridge') {
      if (event.session.connected && event.session.sessionId !== undefined) this.request(machineId, [event.session.sessionId])
      return
    }
    if (event.kind !== 'hook') return
    if (!isSubagentEvent(event.hook) && event.hook.hook_event_name !== 'SessionEnd') this.request(machineId, [event.hook.session_id])
  }

  private onHello(machineId: string, hello: Hello): void {
    this.states.set(machineId, { synced: new Set(), requested: new Map() })
    const ids = hello.sessions.flatMap((s) => (s.sessionId !== undefined && (s.connected || this.recentlyActive(s)) ? [s.sessionId] : []))
    this.request(machineId, ids)
  }

  private request(machineId: string, sessionIds: string[]): void {
    const state = this.states.get(machineId)
    if (state === undefined) return
    const offsets: { sessionId: string; offset: number }[] = []
    for (const sessionId of sessionIds) {
      if (offsets.length >= MAX_HELLO_SESSIONS) break
      if (state.synced.has(sessionId) || this.full.has(`${machineId}/${sessionId}`) || !validTranscriptKey(machineId, sessionId)) continue
      try {
        offsets.push({ sessionId, offset: this.deps.store.offset(machineId, sessionId) ?? 0 })
      } catch (e) {
        this.failure(e)
        continue
      }
      state.synced.add(sessionId)
    }
    if (offsets.length > 0) this.deps.links.transcriptOffsets(machineId, offsets)
  }

  private onAppend(machineId: string, msg: TranscriptAppend): void {
    const state = this.states.get(machineId)
    if (state === undefined) return
    let outcome
    try {
      outcome = this.deps.store.append(machineId, msg.sessionId, msg.offset, msg.lines, msg.reset === true)
    } catch (e) {
      this.failure(e)
      return
    }
    if (outcome.status === 'invalid') return
    state.synced.add(msg.sessionId)
    const key = `${machineId}/${msg.sessionId}`
    if (outcome.status === 'full') {
      if (this.full.has(key)) return
      this.full.add(key)
      this.failure(new Error(`transcript ${msg.sessionId} of ${machineId} reached the size cap`))
      return
    }
    if (this.full.has(key)) return
    if (outcome.status !== 'resend') {
      state.requested.delete(msg.sessionId)
      return
    }
    if (state.requested.get(msg.sessionId) === outcome.offset) return
    state.requested.set(msg.sessionId, outcome.offset)
    this.deps.links.transcriptOffsets(machineId, [{ sessionId: msg.sessionId, offset: outcome.offset }])
  }
}
