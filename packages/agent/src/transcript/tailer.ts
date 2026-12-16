import { closeSync, openSync, readSync, statSync } from 'node:fs'
import type { MirrorEvent } from '@scherff/protocol'
import { parseTranscriptLine } from './parse'

export const TAILER_POLL_MS = 500

export class TranscriptTailer {
  private offset = 0
  private pending = Buffer.alloc(0)
  private timer: ReturnType<typeof setInterval> | undefined
  private readonly toolNames = new Map<string, string>()

  constructor(
    private readonly path: string,
    private readonly onEvents: (events: MirrorEvent[]) => void,
    private readonly pollMs = TAILER_POLL_MS,
  ) {}

  start(fromEnd: boolean): void {
    if (this.timer) return
    this.offset = fromEnd ? this.size() : 0
    this.pending = Buffer.alloc(0)
    this.timer = setInterval(() => {
      this.poll()
    }, this.pollMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  drain(): MirrorEvent[] {
    return this.read()
  }

  private size(): number {
    try {
      return statSync(this.path).size
    } catch {
      return 0
    }
  }

  private poll(): void {
    const events = this.read()
    if (events.length === 0) return
    try {
      this.onEvents(events)
    } catch {
      return
    }
  }

  private readChunk(size: number): Buffer | undefined {
    try {
      const fd = openSync(this.path, 'r')
      try {
        const chunk = Buffer.alloc(size - this.offset)
        const n = readSync(fd, chunk, 0, chunk.length, this.offset)
        return chunk.subarray(0, n)
      } finally {
        closeSync(fd)
      }
    } catch {
      return undefined
    }
  }

  private read(): MirrorEvent[] {
    const size = this.size()
    if (size < this.offset) {
      this.offset = 0
      this.pending = Buffer.alloc(0)
    }
    if (size === this.offset) return []
    const chunk = this.readChunk(size)
    if (!chunk) return []
    this.offset += chunk.length
    let buf = Buffer.concat([this.pending, chunk])
    const events: MirrorEvent[] = []
    for (let nl = buf.indexOf(10); nl !== -1; nl = buf.indexOf(10)) {
      const line = buf.subarray(0, nl).toString('utf8')
      buf = buf.subarray(nl + 1)
      if (line.trim()) events.push(...parseTranscriptLine(line, this.toolNames))
    }
    this.pending = Buffer.from(buf)
    return events
  }
}
