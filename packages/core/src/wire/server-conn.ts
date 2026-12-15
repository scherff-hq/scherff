import type { ServerWebSocket } from 'bun'
import { CLOSE_CODES, Listeners } from '@scherff/protocol'
import type { AgentToHub, CloseReason, Hello, HubSide, HubToAgent } from '@scherff/protocol'

export interface AuthenticatedMachine {
  id: string
  name: string
}

export interface ServerConnection extends HubSide {
  readonly machine: AuthenticatedMachine
  readonly hello: Hello
}

export function sentOk(status: number): boolean {
  return status !== 0
}

export class ServerConn implements ServerConnection {
  open = true
  private readonly messages = new Listeners<AgentToHub>()
  private readonly closes = new Listeners<CloseReason>()
  private idleTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly ws: Pick<ServerWebSocket<unknown>, 'send' | 'close'>,
    readonly machine: AuthenticatedMachine,
    readonly hello: Hello,
    private readonly idleMs: number,
    private readonly onError?: (e: unknown) => void,
  ) {
    this.touch()
  }

  touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.close(CLOSE_CODES.idle, 'idle')
    }, this.idleMs)
  }

  receive(msg: AgentToHub): void {
    if (!this.open) return
    this.touch()
    if (msg.type === 'ping') {
      this.send({ type: 'pong', id: msg.id })
      return
    }
    if (msg.type === 'pong' || msg.type === 'hello') return
    this.messages.emit(msg, this.onError)
  }

  closed(reason: CloseReason): void {
    if (!this.open) return
    this.open = false
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.closes.emit(reason, this.onError)
  }

  send(msg: HubToAgent): boolean {
    if (!this.open) return false
    return sentOk(this.ws.send(JSON.stringify(msg)))
  }

  onMessage(fn: (msg: AgentToHub) => void): () => void {
    return this.messages.add(fn)
  }

  onClose(fn: (reason: CloseReason) => void): () => void {
    return this.closes.add(fn)
  }

  close(code: number = CLOSE_CODES.normal, reason = ''): void {
    if (!this.open) return
    this.ws.close(code, reason)
    this.closed({ code, reason })
  }
}
