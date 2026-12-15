import { errorText } from '../util/exec'
import { realClock, type Clock } from '../util/clock'
import { LineBuffer } from './lines'
import {
  RPC_INTERNAL_ERROR,
  RPC_METHOD_NOT_FOUND,
  rpcMessageSchema,
  type AcpChild,
  type ExitHandler,
  type ExitInfo,
  type NotificationHandler,
  type RequestHandler,
  type RpcMessage,
} from './types'

const STDERR_RING_LINES = 50
const STDERR_LINE_MAX = 500

export type AcpErrorKind = 'rpc' | 'timeout' | 'provider_exited'

export interface AcpErrorInit {
  rpcCode?: number
  data?: unknown
  exitCode?: number
  stderr?: string[]
}

export class AcpError extends Error {
  readonly rpcCode: number | undefined
  readonly data: unknown
  readonly exitCode: number | undefined
  readonly stderr: string[]

  constructor(
    readonly kind: AcpErrorKind,
    message: string,
    init: AcpErrorInit = {},
  ) {
    super(message)
    this.name = 'AcpError'
    this.rpcCode = init.rpcCode
    this.data = init.data
    this.exitCode = init.exitCode
    this.stderr = init.stderr ?? []
  }
}

export function methodNotFound(method: string): AcpError {
  return new AcpError('rpc', `Method not found: ${method}`, { rpcCode: RPC_METHOD_NOT_FOUND })
}

export interface AcpConnectionOptions {
  killMs: number
  drainMs: number
  maxLineLength: number
  log?: (line: string) => void
  clock?: Clock
  stderrLines?: number
}

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: AcpError) => void
  timer: unknown
}

const noop = (): void => undefined

export class AcpConnection {
  readonly exited: Promise<ExitInfo>
  private readonly pending = new Map<number, Pending>()
  private readonly notificationHandlers = new Set<NotificationHandler>()
  private readonly exitHandlers = new Set<ExitHandler>()
  private requestHandler: RequestHandler = (method) => Promise.reject(methodNotFound(method))
  private readonly ring: string[] = []
  private readonly clock: Clock
  private readonly log: (line: string) => void
  private readonly ringSize: number
  private nextId = 1
  private ended: ExitInfo | undefined
  private closing: Promise<void> | undefined

  constructor(
    private readonly child: AcpChild,
    private readonly options: AcpConnectionOptions,
  ) {
    this.clock = options.clock ?? realClock
    this.log = options.log ?? noop
    this.ringSize = options.stderrLines ?? STDERR_RING_LINES
    this.exited = this.watch()
  }

  request(method: string, params: unknown, timeoutMs: number | null): Promise<unknown> {
    if (this.ended !== undefined) return Promise.reject(this.exitError(this.ended))
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? undefined
          : this.clock.setTimeout(() => {
              this.pending.delete(id)
              reject(new AcpError('timeout', `${method} timed out after ${String(timeoutMs)} ms`))
            }, timeoutMs)
      this.pending.set(id, { method, resolve, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  onNotification(handler: NotificationHandler): () => void {
    this.notificationHandlers.add(handler)
    return () => {
      this.notificationHandlers.delete(handler)
    }
  }

  onRequest(handler: RequestHandler): void {
    this.requestHandler = handler
  }

  onExit(handler: ExitHandler): void {
    this.exitHandlers.add(handler)
    if (this.ended !== undefined) handler(this.ended)
  }

  stderrTail(): string[] {
    return [...this.ring]
  }

  close(): Promise<void> {
    this.closing ??= this.shutdown()
    return this.closing
  }

  private async shutdown(): Promise<void> {
    if (this.ended === undefined) {
      this.child.stdin.end()
      this.child.kill('SIGTERM')
      const killer = this.clock.setTimeout(() => {
        this.child.kill('SIGKILL')
      }, this.options.killMs)
      await this.exited
      this.clock.clearTimeout(killer)
    }
    await this.exited
  }

  private write(message: unknown): void {
    try {
      this.child.stdin.write(JSON.stringify(message) + '\n')
    } catch (e) {
      this.log(`write failed: ${errorText(e)}`)
    }
  }

  private async watch(): Promise<ExitInfo> {
    const readers = [this.child.stdout.getReader(), this.child.stderr.getReader()] as const
    const pumps = Promise.all([
      this.pump(readers[0], undefined, (line) => {
        this.onLine(line)
      }),
      this.pump(readers[1], STDERR_LINE_MAX, (line) => {
        this.onStderr(line)
      }),
    ])
    const code = await this.child.exited
    if (!(await this.drained(pumps))) {
      for (const reader of readers) await reader.cancel().catch(noop)
      await pumps
    }
    const info: ExitInfo = { code, stderr: this.stderrTail() }
    this.ended = info
    for (const [id, entry] of [...this.pending]) {
      this.pending.delete(id)
      this.clock.clearTimeout(entry.timer)
      entry.reject(this.exitError(info))
    }
    for (const handler of [...this.exitHandlers]) handler(info)
    return info
  }

  private async drained(pumps: Promise<unknown>): Promise<boolean> {
    let timer: unknown
    const expired = new Promise<boolean>((resolve) => {
      timer = this.clock.setTimeout(() => {
        resolve(false)
      }, this.options.drainMs)
    })
    const done = await Promise.race([pumps.then(() => true), expired])
    this.clock.clearTimeout(timer)
    return done
  }

  private exitError(info: ExitInfo): AcpError {
    return new AcpError('provider_exited', `provider process exited with code ${String(info.code)}`, {
      exitCode: info.code,
      stderr: info.stderr,
    })
  }

  private async pump(reader: ReadableStreamDefaultReader<Uint8Array>, maxLine: number | undefined, onLine: (line: string) => void): Promise<void> {
    const lines =
      maxLine === undefined
        ? new LineBuffer(this.options.maxLineLength, (length) => {
            this.log(`dropped a line of ${String(length)} characters`)
          })
        : new LineBuffer(maxLine)
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        for (const line of lines.push(value)) onLine(line)
      }
      for (const line of lines.flush()) onLine(line)
    } catch (e) {
      this.log(`stream failed: ${errorText(e)}`)
    }
  }

  private onStderr(line: string): void {
    this.ring.push(line.slice(0, STDERR_LINE_MAX))
    if (this.ring.length > this.ringSize) this.ring.splice(0, this.ring.length - this.ringSize)
  }

  private onLine(line: string): void {
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      this.log(`non-json line: ${line.slice(0, STDERR_LINE_MAX)}`)
      return
    }
    const parsed = rpcMessageSchema.safeParse(raw)
    if (!parsed.success) {
      this.log(`ignored line: ${line.slice(0, STDERR_LINE_MAX)}`)
      return
    }
    const message = parsed.data
    if (message.method === undefined) this.onResponse(message)
    else if (message.id === undefined) this.dispatchNotification(message.method, message.params)
    else void this.onAgentRequest(message.id, message.method, message.params)
  }

  private onResponse(message: RpcMessage): void {
    const id = typeof message.id === 'number' ? message.id : Number.NaN
    const entry = this.pending.get(id)
    if (entry === undefined) {
      this.log(`response for unknown request ${String(message.id)}`)
      return
    }
    this.pending.delete(id)
    this.clock.clearTimeout(entry.timer)
    if (message.error === undefined) entry.resolve(message.result)
    else entry.reject(new AcpError('rpc', message.error.message, { rpcCode: message.error.code, data: message.error.data }))
  }

  private dispatchNotification(method: string, params: unknown): void {
    for (const handler of [...this.notificationHandlers]) {
      try {
        handler(method, params)
      } catch (e) {
        this.log(`notification handler failed: ${errorText(e)}`)
      }
    }
  }

  private async onAgentRequest(id: number | string, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.requestHandler(method, params)
      this.write({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (e) {
      const known = e instanceof AcpError && e.rpcCode !== undefined
      this.write({
        jsonrpc: '2.0',
        id,
        error: { code: known ? e.rpcCode : RPC_INTERNAL_ERROR, message: e instanceof Error ? e.message : String(e) },
      })
    }
  }
}
