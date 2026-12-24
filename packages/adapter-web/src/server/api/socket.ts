import type { AdapterContext, CoreEvent } from '@scherff/sdk'
import type { DevicesFrame, SocketFrame } from '@scherff/client/schemas'
import { SOCKET_CLOSE_UNAUTHORIZED } from '@scherff/client/schemas'
import { Boards } from './boards'
import { eventForApi, hasRead, understandsMissed, understandsRead } from './compat'
import type { StreamOwners } from './terminal'

export interface SocketData {
  sessionId: string
  kind: 'cookie' | 'device'
  check: () => Promise<boolean>
  since: number | undefined
  api: number
}

export interface HubSocket {
  data: SocketData
  send(text: string, compress?: boolean): number
  close(code?: number, reason?: string): void
  getBufferedAmount(): number
}

export interface SocketHub {
  start(): void
  stop(): void
  lastSeq(): number
  attach(socket: HubSocket): void
  detach(socket: HubSocket): void
  broadcast(event: CoreEvent): void
  push(frame: SocketFrame | DevicesFrame): void
  closeSession(sessionId: string): void
  closeAll(): void
  setVisible(sessionId: string, clientId: string, visible: boolean, idleSeconds: number): void
  anyVisible(): boolean
}

export interface SocketHubDeps {
  ctx: AdapterContext
  streams: StreamOwners
  recheckMs: number
  beatMs?: number
  now?: () => number
  visibleTtlMs?: number
  idleMs?: number
  onIdle?: (sessionId: string) => void
}

export const RING_MAX = 2000
const BUFFER_LIMIT_BYTES = 8 * 1024 * 1024
const CLOSE_TOO_SLOW = 1013
const COMPRESS_MIN_CHARS = 1024
const BEAT_MS = 30_000
const VISIBLE_TTL_MS = 60_000
const IDLE_MS = 120_000
const BEAT = JSON.stringify({ kind: 'beat' })

const isTransient = (event: CoreEvent): boolean => event.type.startsWith('term.')

const frame = (event: CoreEvent): string => JSON.stringify({ kind: 'event', event })

function superseding(event: CoreEvent): string | undefined {
  if (event.type === 'dashboard.updated') return event.type
  return event.type === 'message.updated' ? event.message.id : undefined
}

function withoutSuperseded(events: CoreEvent[]): CoreEvent[] {
  const newest = new Map<string, CoreEvent>()
  for (const event of events) {
    const key = superseding(event)
    if (key !== undefined) newest.set(key, event)
  }
  return events.filter((event) => {
    const key = superseding(event)
    return key === undefined || newest.get(key) === event
  })
}

class Hub implements SocketHub {
  private readonly sockets = new Set<HubSocket>()
  private readonly visible = new Map<string, { sessionId: string; seen: number; inputAt: number }>()
  private ring: CoreEvent[] = []
  private ringSince = 0
  private readonly boards = new Boards()
  private head = 0
  private epoch = 0
  private unsubscribe: (() => void) | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private beat: ReturnType<typeof setInterval> | undefined

  constructor(private readonly deps: SocketHubDeps) {}

  start(): void {
    this.epoch += 1
    void this.follow(this.epoch)
    this.timer = setInterval(() => {
      this.recheck().catch((error: unknown) => {
        this.warn('socket recheck failed', error)
      })
    }, this.deps.recheckMs)
    this.timer.unref()
    this.beat = setInterval(() => {
      for (const socket of [...this.sockets]) if (socket.data.kind === 'device') this.deliver(socket, BEAT)
    }, this.deps.beatMs ?? BEAT_MS)
    this.beat.unref()
  }

  private async lastKnown(): Promise<number> {
    try {
      return await this.deps.ctx.lastSeq()
    } catch (error) {
      this.warn('last event position is unavailable, replaying everything', error)
      return 0
    }
  }

  private async follow(epoch: number): Promise<void> {
    const last = await this.lastKnown()
    if (epoch !== this.epoch) return
    const from = Math.max(0, last - RING_MAX)
    this.head = from
    this.ringSince = from
    for (const socket of [...this.sockets]) if (socket.data.since !== undefined) this.catchUp(socket, socket.data.since)
    this.unsubscribe = this.deps.ctx.subscribe(from, (event) => {
      this.broadcast(event)
    })
  }

  stop(): void {
    this.epoch += 1
    this.unsubscribe?.()
    this.unsubscribe = undefined
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    if (this.beat !== undefined) clearInterval(this.beat)
    this.beat = undefined
    this.sockets.clear()
    this.visible.clear()
    this.ring = []
  }

  lastSeq(): number {
    return this.head
  }

  attach(socket: HubSocket): void {
    this.sockets.add(socket)
    if (socket.data.since !== undefined) this.catchUp(socket, socket.data.since)
  }

  detach(socket: HubSocket): void {
    if (this.sockets.delete(socket)) this.idle(socket.data.sessionId)
  }

  broadcast(event: CoreEvent): void {
    if (!isTransient(event)) this.record(event)
    const text = frame(event)
    if (!isTransient(event)) {
      const textFor = this.texts(event, text)
      for (const socket of [...this.sockets]) if (event.seq > (socket.data.since ?? -1)) this.deliver(socket, textFor(socket))
      return
    }
    const owner = 'streamId' in event ? this.deps.streams.ownerOf(event.streamId) : undefined
    if (owner !== undefined) for (const socket of [...this.sockets]) if (socket.data.sessionId === owner) this.deliver(socket, text)
    if (event.type === 'term.end') this.deps.streams.forget(event.streamId)
  }

  private texts(event: CoreEvent, text: string): (socket: HubSocket) => string {
    if (event.type === 'dashboard.updated') return this.boards.next(event, text)
    const legacy = hasRead(event) ? frame(eventForApi(1, event)) : text
    return (socket) => (understandsRead(socket.data.api) ? text : legacy)
  }

  push(pushed: SocketFrame | DevicesFrame): void {
    const text = JSON.stringify(pushed)
    for (const socket of [...this.sockets]) this.deliver(socket, text)
  }

  closeSession(sessionId: string): void {
    this.closeWhere((socket) => socket.data.sessionId === sessionId)
  }

  closeAll(): void {
    this.closeWhere(() => true)
  }

  setVisible(sessionId: string, clientId: string, visible: boolean, idleSeconds: number): void {
    const now = (this.deps.now ?? Date.now)()
    this.prune(now)
    const key = `${sessionId}\n${clientId}`
    if (visible) this.visible.set(key, { sessionId, seen: now, inputAt: now - idleSeconds * 1000 })
    else this.visible.delete(key)
  }

  anyVisible(): boolean {
    const now = (this.deps.now ?? Date.now)()
    this.prune(now)
    const live = new Set<string>()
    for (const socket of this.sockets) live.add(socket.data.sessionId)
    const idleMs = this.deps.idleMs ?? IDLE_MS
    for (const entry of this.visible.values()) if (live.has(entry.sessionId) && now - entry.inputAt <= idleMs) return true
    return false
  }

  private prune(now: number): void {
    const limit = now - (this.deps.visibleTtlMs ?? VISIBLE_TTL_MS)
    for (const [key, entry] of this.visible) if (entry.seen <= limit) this.visible.delete(key)
  }

  private warn(message: string, error: unknown): void {
    this.deps.ctx.log({ level: 'warn', message, data: { error: String(error) } })
  }

  private deliver(socket: HubSocket, text: string): void {
    try {
      if (socket.getBufferedAmount() > BUFFER_LIMIT_BYTES) {
        this.sockets.delete(socket)
        socket.close(CLOSE_TOO_SLOW, 'slow')
        this.idle(socket.data.sessionId)
        return
      }
      socket.send(text, text.length >= COMPRESS_MIN_CHARS)
    } catch (error) {
      this.warn('socket send failed', error)
    }
  }

  private record(event: CoreEvent): void {
    this.head = Math.max(this.head, event.seq)
    if (event.type === 'resync') {
      this.ring = []
      this.ringSince = this.head
      this.boards.forget()
      return
    }
    if (event.type === 'dashboard.updated') this.ring = this.ring.filter((kept) => kept.type !== event.type)
    this.ring.push(event)
    if (this.ring.length > RING_MAX) this.ringSince = this.ring.shift()?.seq ?? this.ringSince
  }

  private catchUp(socket: HubSocket, since: number): void {
    if (since >= this.ringSince && since <= this.head) this.boards.upToDate(socket)
    if (since >= this.head) return
    if (since < this.ringSince) {
      this.deliver(socket, frame({ type: 'resync', seq: this.head, at: Date.now() }))
      return
    }
    const { api } = socket.data
    const missed = withoutSuperseded(this.ring.filter((event) => event.seq > since)).map((event) => eventForApi(api, event))
    if (understandsMissed(api)) this.deliver(socket, JSON.stringify({ kind: 'events', events: missed }))
    else for (const event of missed) this.deliver(socket, frame(event))
  }

  private idle(sessionId: string): void {
    for (const socket of this.sockets) if (socket.data.sessionId === sessionId) return
    for (const [key, entry] of this.visible) if (entry.sessionId === sessionId) this.visible.delete(key)
    this.deps.onIdle?.(sessionId)
  }

  private closeWhere(match: (socket: HubSocket) => boolean): void {
    for (const socket of [...this.sockets]) {
      if (!match(socket)) continue
      this.sockets.delete(socket)
      try {
        socket.close(SOCKET_CLOSE_UNAUTHORIZED, 'unauthorized')
      } catch (error) {
        this.warn('socket close failed', error)
      }
      this.idle(socket.data.sessionId)
    }
  }

  private async recheck(): Promise<void> {
    const verdicts = new Map<string, boolean>()
    for (const socket of [...this.sockets]) {
      const { sessionId } = socket.data
      const valid = verdicts.get(sessionId) ?? (await socket.data.check())
      verdicts.set(sessionId, valid)
      if (!valid) this.closeWhere((candidate) => candidate === socket)
    }
  }
}

export function createSocketHub(deps: SocketHubDeps): SocketHub {
  return new Hub(deps)
}
