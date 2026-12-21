import { MAX_TRANSCRIPT_LINES, type AgentToHub } from '@scherff/protocol'
import { readCompleteLines, type LineRead } from '../transcript/lines'
import { AgentFailure } from '../util/failure'
import type { CoreContext } from './context'
import { byteSize, chunkItems, omittedLine, transcriptLineBytes } from './fit'

export const TRANSCRIPT_READ_BYTES = 4 * 1024 * 1024
export const MAX_PUMP_READS = 4

interface TranscriptEntry {
  path?: string
  next?: number
  live: boolean
  settled?: boolean
}

export function isMainTranscript(sessionId: string, path: string): boolean {
  if (/[\\/]subagents[\\/]/.test(path)) return false
  return path.split(/[\\/]/).pop() === `${sessionId}.jsonl`
}

export class TranscriptStreams {
  private entries = new Map<string, TranscriptEntry>()

  constructor(
    private readonly ctx: CoreContext,
    private readonly grown: (sessionId: string) => void = () => undefined,
  ) {}

  pathOf(sessionId: string): string | undefined {
    return this.entries.get(sessionId)?.path
  }

  offset(sessionId: string): number | undefined {
    return this.entries.get(sessionId)?.next
  }

  track(sessionId: string, path: string): void {
    if (!isMainTranscript(sessionId, path)) return
    const entry = this.entries.get(sessionId) ?? { live: true }
    entry.live = true
    entry.settled = false
    if (entry.path !== path) entry.path = path
    this.entries.set(sessionId, entry)
    this.pump(sessionId)
  }

  untrack(sessionId: string): void {
    const entry = this.entries.get(sessionId)
    if (!entry) return
    entry.live = false
    this.pump(sessionId)
  }

  pumpAll(): void {
    for (const [sessionId, entry] of [...this.entries]) if (entry.live || entry.settled !== true) this.pump(sessionId)
  }

  pump(sessionId: string, reads = MAX_PUMP_READS): boolean {
    const entry = this.entries.get(sessionId)
    if (!entry) return false
    for (let i = 0; i < reads; i++) {
      if (entry.path === undefined || entry.next === undefined || !this.ctx.isOpen()) return false
      const r = this.read(entry.path, entry.next)
      if (r === undefined) return false
      if (r.lines.length === 0 && !r.reset) {
        if (!entry.live) entry.settled = true
        return true
      }
      if (!this.lines(sessionId, r.offset, r.lines, r.reset)) return false
      entry.next = r.next
      this.grown(sessionId)
    }
    return false
  }

  applyOffsets(offsets: { sessionId: string; offset: number }[]): void {
    for (const { sessionId, offset } of offsets) {
      if (this.seek(sessionId, offset)) this.pump(sessionId)
    }
  }

  flush(sessionId: string, fromOffset: number): { offset: number } {
    const entry = this.seek(sessionId, fromOffset)
    if (!entry?.path) throw new AgentFailure('unknown_session', { session: sessionId })
    if (!this.pump(sessionId, Number.MAX_SAFE_INTEGER)) throw new AgentFailure('internal', { session: sessionId }, 'transcript not flushed')
    return { offset: entry.next ?? fromOffset }
  }

  forgetOffsets(): void {
    for (const [sessionId, entry] of [...this.entries]) {
      if (entry.live) delete entry.next
      else this.entries.delete(sessionId)
    }
  }

  lines(sessionId: string, offset: number, lines: string[], reset = false): boolean {
    if (lines.length === 0) return reset ? this.ctx.send({ type: 'transcriptAppend', sessionId, offset, lines: [], reset }) : true
    const end = lines.reduce((sum, l) => sum + transcriptLineBytes(l), offset)
    const base = byteSize({ type: 'transcriptAppend', sessionId, offset: end, lines: [], reset })
    const fitted = lines.map((line) => ({ line, sent: base + byteSize(line) > this.ctx.budget ? omittedLine(line) : line }))
    let at = offset
    let first = true
    for (const chunk of chunkItems(
      fitted.map((f) => f.sent),
      MAX_TRANSCRIPT_LINES,
      this.ctx.budget,
      base,
    )) {
      const originals = fitted.splice(0, chunk.length)
      const msg: AgentToHub =
        first && reset
          ? { type: 'transcriptAppend', sessionId, offset: at, lines: chunk, reset }
          : { type: 'transcriptAppend', sessionId, offset: at, lines: chunk }
      if (!this.ctx.send(msg)) return false
      first = false
      at += originals.reduce((sum, f) => sum + transcriptLineBytes(f.line), 0)
    }
    return true
  }

  private read(path: string, offset: number): LineRead | undefined {
    try {
      return (this.ctx.deps.readLines ?? ((p, o) => readCompleteLines(p, o, TRANSCRIPT_READ_BYTES)))(path, offset)
    } catch (e) {
      this.ctx.failed(e)
      return undefined
    }
  }

  private seek(sessionId: string, offset: number): TranscriptEntry | undefined {
    let entry = this.entries.get(sessionId)
    if (!entry) {
      const session = this.ctx.deps.sessions().find((s) => s.sessionId === sessionId)
      const path = session?.transcriptPath ?? this.resolve(sessionId, session?.cwd ?? this.ctx.deps.storedCwd(sessionId))
      if (path !== undefined && !isMainTranscript(sessionId, path)) return undefined
      const live = session?.connected === true && session.status !== 'ended'
      entry = path === undefined ? { live } : { path, live }
      this.entries.set(sessionId, entry)
    }
    entry.next = offset
    entry.settled = false
    return entry
  }

  private resolve(sessionId: string, cwd: string | undefined): string | undefined {
    try {
      return this.ctx.deps.transcriptPath?.(sessionId, cwd)
    } catch (e) {
      this.ctx.failed(e)
      return undefined
    }
  }
}
