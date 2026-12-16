import {
  BACKOFF_MS,
  CLOSE_CODES,
  Listeners,
  MAX_MISSED_PONGS,
  PING_INTERVAL_MS,
  decodeHubToAgent,
  unknownCommandResult,
  type AgentSide,
  type AgentToHub,
  type CloseReason,
  type HubToAgent,
} from '@scherff/protocol'

export interface WsClientOptions {
  url: string
  token: string
  pingIntervalMs?: number
  backoffMs?: number[]
  onError?(e: unknown): void
  onDrop?(reason: CloseReason): void
}

type BunWebSocketConstructor = new (url: string, options: Bun.WebSocketOptions) => WebSocket

const BunWebSocket = WebSocket as unknown as BunWebSocketConstructor

export function mismatchMessage(reason: string): string {
  const side = reason === 'older' || reason === 'newer' ? `this agent is ${reason} than the hub` : 'the hub does not accept this agent protocol version'
  return `hub closed the connection because of a protocol mismatch: ${side}; the agent stops reconnecting, update it to match the hub`
}

export class WsClientTransport implements AgentSide {
  open = false
  private readonly messages = new Listeners<HubToAgent>()
  private readonly closes = new Listeners<CloseReason>()
  private readonly opens = new Listeners<undefined>()
  private ws: WebSocket | undefined
  private attempt = 0
  private stopped = false
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private pingTimer: ReturnType<typeof setInterval> | undefined
  private pingId = 0
  private awaitingPong = false
  private missed = 0

  constructor(private readonly options: WsClientOptions) {}

  start(): void {
    this.stopped = false
    this.connect()
  }

  onOpen(fn: () => void): () => void {
    return this.opens.add(fn)
  }

  onMessage(fn: (msg: HubToAgent) => void): () => void {
    return this.messages.add(fn)
  }

  onClose(fn: (reason: CloseReason) => void): () => void {
    return this.closes.add(fn)
  }

  send(msg: AgentToHub): boolean {
    if (!this.open || !this.ws) return false
    this.ws.send(JSON.stringify(msg))
    return true
  }

  close(code: number = CLOSE_CODES.normal, reason = ''): void {
    this.stopped = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.ws?.close(code, reason)
    this.dropped({ code, reason })
  }

  private report(e: unknown): void {
    this.options.onError?.(e)
  }

  private connect(): void {
    const ws = new BunWebSocket(this.options.url, { headers: { Authorization: `Bearer ${this.options.token}` } })
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.open = true
      this.attempt = 0
      this.startPing()
      this.opens.emit(undefined, (e) => {
        this.report(e)
      })
    }
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.receive(typeof ev.data === 'string' ? ev.data : String(ev.data))
    }
    ws.onerror = () => undefined
    ws.onclose = (ev) => {
      if (this.ws === ws) this.closed(ev.code, ev.reason)
    }
  }

  private closed(code: number, reason: string): void {
    if (!this.open) this.options.onError?.(new Error(`hub connection failed (${String(code)})`))
    this.dropped({ code, reason })
    if (code === CLOSE_CODES.protocolMismatch) {
      this.stopped = true
      this.options.onError?.(new Error(mismatchMessage(reason)))
      return
    }
    this.scheduleReconnect()
  }

  private receive(raw: string): void {
    const msg = decodeHubToAgent(raw)
    if (!msg) {
      const reply = unknownCommandResult(raw)
      if (reply) this.send(reply)
      this.options.onError?.(new Error('invalid message from hub'))
      return
    }
    if (msg.type === 'pong') {
      if (msg.id === this.pingId) {
        this.awaitingPong = false
        this.missed = 0
      }
      return
    }
    if (msg.type === 'ping') {
      this.send({ type: 'pong', id: msg.id })
      return
    }
    this.messages.emit(msg, (e) => {
      this.report(e)
    })
  }

  private dropped(reason: CloseReason): void {
    this.stopPing()
    this.ws = undefined
    if (!this.open) return
    this.open = false
    if (!this.stopped) this.options.onDrop?.(reason)
    this.closes.emit(reason, (e) => {
      this.report(e)
    })
  }

  private scheduleReconnect(): void {
    if (this.stopped) return
    const steps = this.options.backoffMs ?? BACKOFF_MS
    const delay = steps[Math.min(this.attempt, steps.length - 1)] ?? 0
    this.attempt += 1
    this.reconnectTimer = setTimeout(() => {
      if (!this.stopped) this.connect()
    }, delay)
  }

  private startPing(): void {
    this.stopPing()
    this.awaitingPong = false
    this.missed = 0
    this.pingTimer = setInterval(() => {
      this.tick()
    }, this.options.pingIntervalMs ?? PING_INTERVAL_MS)
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.pingTimer = undefined
  }

  private tick(): void {
    if (this.awaitingPong) {
      this.missed += 1
      if (this.missed >= MAX_MISSED_PONGS) {
        const ws = this.ws
        this.dropped({ code: CLOSE_CODES.pongTimeout, reason: 'pong timeout' })
        ws?.close(CLOSE_CODES.pongTimeout, 'pong timeout')
        this.scheduleReconnect()
        return
      }
    }
    this.awaitingPong = true
    this.pingId += 1
    this.send({ type: 'ping', id: this.pingId })
  }
}
