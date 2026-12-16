import type { Hello, PermissionRequest } from '@scherff/protocol'
import type { Records } from '../bus/records'
import type { Links } from '../links/links'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import type { HubSession, SessionDirectory } from './directory'

export type BackState = 'alive' | 'ended'

export interface PresenceSink {
  onBridge(s: HubSession): Promise<void>
  onMachineBack(s: HubSession, state: BackState): Promise<void>
  onMachineGone(s: HubSession, stillGone: () => boolean): Promise<void>
  onPermission(s: HubSession, request: PermissionRequest): Promise<void>
}

export interface Presence {
  onHello(machineId: string, hello: Hello): Promise<void>
  onGone(machineId: string): Promise<void>
  noticeStale(s: HubSession): Promise<void>
  attach(links: Links): () => void
}

export interface PresenceOptions {
  directory: SessionDirectory
  store: Store
  records: Records
  machines: () => Promise<Machine[]>
  isOnline: (machineId: string) => boolean
  sink: PresenceSink
  clock: Clock
  graceMs: number
  log: (scope: string) => (e: unknown) => void
}

class HubPresence implements Presence {
  private readonly noticed = new Set<string>()
  private readonly pending = new Map<string, { handle?: unknown }>()
  private readonly failure: (e: unknown) => void

  constructor(private readonly options: PresenceOptions) {
    this.failure = options.log('presence')
  }

  async onHello(machineId: string, hello: Hello): Promise<void> {
    this.cancel(machineId)
    const { directory, sink } = this.options
    const before = new Map(directory.sessionsOf(machineId).map((s) => [s.key, s.connected]))
    const sessions = await directory.reconcile(machineId, hello.sessions)
    for (const s of sessions) {
      const was = before.get(s.key)
      if (directory.isStale(s)) {
        await this.noticeStale(s)
        continue
      }
      const unchanged = was === s.connected || (was === undefined && !s.connected)
      if (!unchanged) await sink.onBridge(s)
      await sink.onMachineBack(s, s.connected ? 'alive' : 'ended')
    }
    for (const p of hello.permissions ?? []) {
      const s = directory.get(`${p.tag}@${machineId}`)
      if (s?.connected === true && !directory.isStale(s)) await sink.onPermission(s, p.request)
    }
  }

  async onGone(machineId: string): Promise<void> {
    const { directory, sink, isOnline } = this.options
    const gone = directory.markGone(machineId)
    for (const s of gone) {
      if (isOnline(machineId)) break
      if (directory.isStale(s)) continue
      await sink.onMachineGone(s, () => !isOnline(machineId))
    }
  }

  attach(links: Links): () => void {
    const stops = [
      links.onMessage('hello', (machineId, hello) => {
        this.onHello(machineId, hello).catch(this.failure)
      }),
      links.onGone((machineId) => {
        this.defer(machineId)
      }),
    ]
    return () => {
      for (const stop of stops) stop()
      for (const machineId of [...this.pending.keys()]) this.cancel(machineId)
    }
  }

  private defer(machineId: string): void {
    if (this.pending.has(machineId)) return
    const { clock, graceMs, isOnline } = this.options
    const slot: { handle?: unknown } = {}
    this.pending.set(machineId, slot)
    slot.handle = clock.setTimeout(() => {
      if (this.pending.get(machineId) !== slot) return
      this.pending.delete(machineId)
      if (isOnline(machineId)) return
      this.onGone(machineId).catch(this.failure)
    }, graceMs)
  }

  private cancel(machineId: string): void {
    const slot = this.pending.get(machineId)
    if (slot === undefined) return
    this.pending.delete(machineId)
    this.options.clock.clearTimeout(slot.handle)
  }

  async noticeStale(s: HubSession): Promise<void> {
    const { directory, store, records, machines } = this.options
    if (!s.connected || s.sessionId === undefined) return
    const key = `${s.key}/${s.sessionId}`
    const owner = directory.ownerOf(s.sessionId)
    if (this.noticed.has(key) || owner === undefined) return
    const conversation = await store.conversations.findBySession(owner, s.sessionId)
    if (conversation === undefined) return
    this.noticed.add(key)
    const name = (await machines()).find((m) => m.id === owner)?.name ?? owner
    await records.createMessage({
      conversationId: conversation.id,
      author: { kind: 'system' },
      blocks: [{ type: 'notice', code: 'handed_off', params: { machine: name } }],
    })
  }
}

export function createPresence(options: PresenceOptions): Presence {
  return new HubPresence(options)
}
