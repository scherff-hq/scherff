import { randomUUID } from 'node:crypto'
import { COMMAND_TIMEOUTS_MS, type CommandArgs, type CommandName } from './commands'
import type { CommandResult } from './commands-results'
import type { AgentError } from './errors'
import type { AgentSide, HubSide } from './transport'

export const RPC_TIMEOUT_MS = 30_000

export type RpcErrorKind = 'timeout' | 'closed' | 'remote' | 'unsent'

export class RpcError extends Error {
  constructor(
    readonly kind: RpcErrorKind,
    message: string,
    readonly error?: AgentError,
  ) {
    super(message)
  }
}

export class AgentCommandError extends Error {
  constructor(readonly error: AgentError) {
    super(error.code)
  }
}

interface Pending {
  resolve(data: unknown): void
  reject(e: RpcError): void
  timer: ReturnType<typeof setTimeout>
}

export class RpcClient {
  private pending = new Map<string, Pending>()
  private unsubscribe: (() => void)[]

  constructor(
    private transport: HubSide,
    private opts: { timeoutMs?: number; newId?: () => string } = {},
  ) {
    this.unsubscribe = [
      transport.onMessage((msg) => {
        if (msg.type !== 'result') return
        if (msg.ok) this.settle(msg.requestId, { data: msg.data })
        else this.settle(msg.requestId, { error: msg.error })
      }),
      transport.onClose(() => {
        this.cancelAll()
      }),
    ]
  }

  get inFlight(): number {
    return this.pending.size
  }

  request<N extends CommandName>(name: N, args: CommandArgs<N>, timeoutMs = this.opts.timeoutMs ?? COMMAND_TIMEOUTS_MS[name]): Promise<CommandResult<N>> {
    const requestId = (this.opts.newId ?? randomUUID)()
    return new Promise((resolve, reject) => {
      if (!this.transport.open) {
        reject(new RpcError('closed', `${name}: transport closed`))
        return
      }
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new RpcError('timeout', `${name}: no result within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      this.pending.set(requestId, { resolve: resolve, reject, timer })
      const sent = this.transport.send({ type: 'command', requestId, name, args } as Parameters<HubSide['send']>[0])
      if (!sent) {
        clearTimeout(timer)
        this.pending.delete(requestId)
        reject(new RpcError('unsent', `${name}: send failed`))
      }
    })
  }

  cancelAll(): void {
    const all = [...this.pending.values()]
    this.pending.clear()
    for (const p of all) {
      clearTimeout(p.timer)
      p.reject(new RpcError('closed', 'transport closed'))
    }
  }

  dispose(): void {
    this.unsubscribe.forEach((u) => {
      u()
    })
    this.cancelAll()
  }

  private settle(requestId: string, outcome: { data?: unknown; error?: AgentError }): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    clearTimeout(p.timer)
    if (outcome.error) p.reject(new RpcError('remote', outcome.error.code, outcome.error))
    else p.resolve(outcome.data)
  }
}

export type CommandHandlers = {
  [N in CommandName]?: (args: CommandArgs<N>) => Promise<CommandResult<N>> | CommandResult<N>
}

export function serveCommands(transport: AgentSide, handlers: CommandHandlers): () => void {
  return transport.onMessage((msg) => {
    if (msg.type !== 'command') return
    const reply = (r: { ok: true; data?: unknown } | { ok: false; error: AgentError }) => transport.send({ type: 'result', requestId: msg.requestId, ...r })
    const handler = handlers[msg.name] as ((args: unknown) => unknown) | undefined
    if (!handler) {
      reply({ ok: false, error: { code: 'not_implemented', params: { command: msg.name } } })
      return
    }
    Promise.resolve()
      .then(() => handler(msg.args))
      .then(
        (data) => reply(data === undefined ? { ok: true } : { ok: true, data }),
        (e: unknown) =>
          reply({ ok: false, error: e instanceof AgentCommandError ? e.error : { code: 'internal', detail: e instanceof Error ? e.message : String(e) } }),
      )
  })
}
