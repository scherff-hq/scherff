import { decodeAgentToHub, decodeHubToAgent, unknownCommandResult } from './codec'
import type { AgentToHub, HubToAgent } from './messages'

export interface CloseReason {
  code: number
  reason: string
}

export interface Transport<In, Out> {
  readonly open: boolean
  send(msg: Out): boolean
  onMessage(fn: (msg: In) => void): () => void
  onClose(fn: (reason: CloseReason) => void): () => void
  close(code?: number, reason?: string): void
}

export type HubSide = Transport<AgentToHub, HubToAgent>
export type AgentSide = Transport<HubToAgent, AgentToHub>

export const PING_INTERVAL_MS = 30_000
export const MAX_MISSED_PONGS = 2
export const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000]
export const HELLO_TIMEOUT_MS = 10_000
export const MAX_FRAME_BYTES = 1024 * 1024
export const BACKPRESSURE_LIMIT_BYTES = 4 * MAX_FRAME_BYTES
export const IDLE_TIMEOUT_MS = PING_INTERVAL_MS * (MAX_MISSED_PONGS + 0.5)

export const CLOSE_CODES = {
  normal: 1000,
  badHello: 4400,
  machineMismatch: 4403,
  revoked: 4403,
  helloTimeout: 4408,
  idle: 4409,
  replaced: 4410,
  pongTimeout: 4411,
  protocolMismatch: 4426,
} as const

export class Listeners<T> {
  private fns = new Set<(v: T) => void>()

  add(fn: (v: T) => void): () => void {
    this.fns.add(fn)
    return () => this.fns.delete(fn)
  }

  emit(v: T, onError?: (e: unknown) => void): void {
    for (const fn of [...this.fns]) {
      try {
        fn(v)
      } catch (e) {
        onError?.(e)
      }
    }
  }
}

class MemoryEnd<In, Out> implements Transport<In, Out> {
  peer!: MemoryEnd<Out, In>
  open = true
  private messages = new Listeners<In>()
  private closes = new Listeners<CloseReason>()

  constructor(
    private decodeInbound: (raw: string) => In | null,
    private onInvalid?: (raw: string) => Out | null,
  ) {}

  deliver(raw: string): void {
    if (!this.open) return
    const msg = this.decodeInbound(raw)
    if (msg) {
      this.messages.emit(msg)
      return
    }
    const reply = this.onInvalid?.(raw)
    if (reply) this.send(reply)
  }

  send(msg: Out): boolean {
    if (!this.open) return false
    const raw = JSON.stringify(msg)
    const peer = this.peer
    queueMicrotask(() => {
      peer.deliver(raw)
    })
    return true
  }

  onMessage(fn: (msg: In) => void): () => void {
    return this.messages.add(fn)
  }

  onClose(fn: (reason: CloseReason) => void): () => void {
    return this.closes.add(fn)
  }

  shut(reason: CloseReason): void {
    if (!this.open) return
    this.open = false
    this.closes.emit(reason)
  }

  close(code: number = CLOSE_CODES.normal, reason = ''): void {
    this.shut({ code, reason })
    this.peer.shut({ code, reason })
  }
}

export function memoryTransportPair(): { hub: HubSide; agent: AgentSide } {
  const hub = new MemoryEnd<AgentToHub, HubToAgent>(decodeAgentToHub)
  const agent = new MemoryEnd<HubToAgent, AgentToHub>(decodeHubToAgent, unknownCommandResult)
  hub.peer = agent
  agent.peer = hub
  return { hub, agent }
}
