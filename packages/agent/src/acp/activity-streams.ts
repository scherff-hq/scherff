import type { AgentToHub, TermView } from '@scherff/protocol'
import { realClock, type Clock } from '../util/clock'
import { TERM_BATCH_BYTES, TERM_FLUSH_MS, TERM_MAX_STREAMS } from '../tmux/term-stream'
import type { ActivityLog } from './activity-log'

const ACTIVITY_COLS = 80
const ACTIVITY_ROWS = 24

const HIDE_CURSOR = '\x1b[?25l'

interface ActivitySource {
  activityOf(tag: string): ActivityLog | undefined
}

export interface ActivityStreamsDeps {
  source: ActivitySource
  send(msg: AgentToHub): boolean
  clock?: Clock
  maxStreams?: number
}

interface Stream {
  pending: string
  timer: unknown
  unsubscribe: () => void
}

function chunks(text: string): string[] {
  const out: string[] = []
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + TERM_BATCH_BYTES)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1
    out.push(text.slice(at, end))
    at = end
  }
  return out
}

export class ActivityStreams {
  private readonly streams = new Map<string, Stream>()
  private readonly clock: Clock

  constructor(private readonly deps: ActivityStreamsDeps) {
    this.clock = deps.clock ?? realClock
  }

  get size(): number {
    return this.streams.size
  }

  has(streamId: string): boolean {
    return this.streams.has(streamId)
  }

  open(tag: string, streamId: string): TermView | undefined {
    const log = this.deps.source.activityOf(tag)
    if (log === undefined || log.over) return undefined
    if (this.streams.has(streamId)) throw new Error('stream exists')
    if (this.streams.size >= (this.deps.maxStreams ?? TERM_MAX_STREAMS)) throw new Error('too many streams')
    const stream: Stream = { pending: '', timer: undefined, unsubscribe: () => undefined }
    stream.unsubscribe = log.subscribe({
      append: (text) => {
        this.queue(streamId, stream, text)
      },
      end: () => {
        this.finish(streamId, stream)
      },
    })
    this.streams.set(streamId, stream)
    return { cols: ACTIVITY_COLS, rows: ACTIVITY_ROWS, cursorX: 0, cursorY: 0, snapshot: HIDE_CURSOR + log.snapshot(), readOnly: true }
  }

  close(streamId: string): void {
    const stream = this.streams.get(streamId)
    if (stream === undefined) return
    this.streams.delete(streamId)
    this.clock.clearTimeout(stream.timer)
    stream.unsubscribe()
  }

  closeAll(): void {
    for (const id of [...this.streams.keys()]) this.close(id)
  }

  private queue(streamId: string, stream: Stream, text: string): void {
    stream.pending += text
    if (stream.pending.length >= TERM_BATCH_BYTES) this.flush(streamId, stream)
    else
      stream.timer ??= this.clock.setTimeout(() => {
        this.flush(streamId, stream)
      }, TERM_FLUSH_MS)
  }

  private flush(streamId: string, stream: Stream): void {
    this.clock.clearTimeout(stream.timer)
    stream.timer = undefined
    const all = stream.pending
    stream.pending = ''
    for (const data of chunks(all)) this.deps.send({ type: 'termData', streamId, data })
  }

  private finish(streamId: string, stream: Stream): void {
    if (this.streams.get(streamId) !== stream) return
    this.flush(streamId, stream)
    this.close(streamId)
    this.deps.send({ type: 'termEnd', streamId })
  }
}
