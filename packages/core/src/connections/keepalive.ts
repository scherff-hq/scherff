import type { Clock } from '@scherff/protocol'
import { toErrorBody } from './translate/response'
import { isRecord } from './translate/signatures'

export interface KeepAliveOptions {
  afterMs: number
  everyMs: number
  clock: Clock
  abort(): void
}

const encoder = new TextEncoder()
const MARK = encoder.encode('event: ping\ndata: {"type":"ping"}\n\n')
const UNREACHABLE = 'the model service could not be reached'
const NOT_A_STREAM = 'the model service did not send an event stream'
const BAD_GATEWAY = 502
const LONGEST_BOUNDARY = 4
const LF = 10
const CR = 13

function atBoundary(chunk: Uint8Array): boolean {
  const n = chunk.length
  if (n >= 2 && chunk[n - 1] === LF && chunk[n - 2] === LF) return true
  return n >= 4 && chunk[n - 1] === LF && chunk[n - 2] === CR && chunk[n - 3] === LF && chunk[n - 4] === CR
}

function errorEvent(body: unknown): Uint8Array {
  return encoder.encode(`event: error\ndata: ${JSON.stringify(body)}\n\n`)
}

function shaped(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) && parsed.type === 'error' && isRecord(parsed.error) ? parsed : undefined
  } catch {
    return undefined
  }
}

async function errorOf(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '')
  return shaped(text) ?? toErrorBody(response.status, text).body
}

function isEventStream(response: Response): boolean {
  return response.ok && response.body !== null && (response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream') ?? false)
}

class Relayed {
  private timer: unknown
  private reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  private controller: ReadableStreamDefaultController<Uint8Array> | undefined
  private wake: () => void = () => undefined
  private stopped = false
  private due = false
  private tail = new Uint8Array()

  constructor(
    private readonly pending: Promise<Response>,
    private readonly options: KeepAliveOptions,
  ) {}

  stream(late: boolean): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller
        if (late) this.write(MARK)
        this.arm()
        void this.run()
      },
      pull: () => {
        this.wake()
      },
      cancel: () => {
        this.stop()
        this.wake()
        this.options.abort()
        void this.reader?.cancel().catch(() => undefined)
        void this.pending.then((response) => response.body?.cancel()).catch(() => undefined)
      },
    })
  }

  private write(bytes: Uint8Array): void {
    this.controller?.enqueue(bytes)
    this.tail = new Uint8Array([...this.tail, ...bytes.slice(-LONGEST_BOUNDARY)].slice(-LONGEST_BOUNDARY))
  }

  private boundary(): boolean {
    return this.tail.length === 0 || atBoundary(this.tail)
  }

  private stop(): void {
    this.stopped = true
    this.options.clock.clearTimeout(this.timer)
  }

  private arm(): void {
    this.options.clock.clearTimeout(this.timer)
    this.timer = this.options.clock.setTimeout(() => {
      if (this.stopped) return
      if (this.boundary()) {
        this.write(MARK)
        this.arm()
      } else this.due = true
    }, this.options.everyMs)
  }

  private fail(body: unknown): void {
    if (this.stopped) return
    this.write(errorEvent(body))
    this.stop()
    this.controller?.close()
  }

  private async run(): Promise<void> {
    let response: Response
    try {
      response = await this.pending
    } catch {
      if (!this.stopped) this.fail(toErrorBody(BAD_GATEWAY, UNREACHABLE).body)
      return
    }
    if (this.stopped) {
      await response.body?.cancel().catch(() => undefined)
      return
    }
    if (!response.ok) this.fail(await errorOf(response))
    else if (response.body === null || !isEventStream(response)) {
      await response.body?.cancel().catch(() => undefined)
      this.fail(toErrorBody(BAD_GATEWAY, NOT_A_STREAM).body)
    } else await this.pump(response.body.getReader())
  }

  private async pump(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    this.reader = reader
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (this.stopped) return
        if (done) {
          this.stop()
          this.controller?.close()
          return
        }
        this.write(value)
        this.arm()
        if (this.due && this.boundary()) {
          this.due = false
          this.write(MARK)
        }
        await this.room()
      }
    } catch (e) {
      if (this.stopped) return
      this.stop()
      this.controller?.error(e)
    }
  }

  private async room(): Promise<void> {
    if ((this.controller?.desiredSize ?? 1) > 0) return
    await new Promise<void>((resolve) => {
      this.wake = resolve
    })
  }
}

export async function keepAlive(start: () => Promise<Response>, options: KeepAliveOptions): Promise<Response> {
  const pending = start()
  const early = await new Promise<Response | undefined>((resolve, reject) => {
    const timer = options.clock.setTimeout(() => {
      resolve(undefined)
    }, options.afterMs)
    pending.then(
      (response) => {
        options.clock.clearTimeout(timer)
        resolve(response)
      },
      (e: unknown) => {
        options.clock.clearTimeout(timer)
        reject(e instanceof Error ? e : new Error(UNREACHABLE))
      },
    )
  })
  if (early === undefined) {
    const headers = { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }
    return new Response(new Relayed(pending, options).stream(true), { status: 200, headers })
  }
  if (!isEventStream(early)) return early
  return new Response(new Relayed(pending, options).stream(false), { status: early.status, headers: early.headers })
}
