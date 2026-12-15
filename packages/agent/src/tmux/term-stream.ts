import { TERM_INPUT_MAX, type AgentToHub, type TermView } from '@scherff/protocol'
import { realClock, type Clock } from '../util/clock'
import type { Exec } from '../util/exec'
import { controlSpawner, hexArgs, unescapeOutput, type ControlProc, type SpawnControl } from './term-control'

export const TERM_MAX_STREAMS = 8
export const TERM_FLUSH_MS = 16
export const TERM_BATCH_BYTES = 64 * 1024
export const TERM_DETACH_KILL_MS = 1_000
export const TERM_ATTACH_TIMEOUT_MS = 5_000

const ALTERNATE_SCREEN = '\x1b[?1049h'

export interface TermStreamsDeps {
  exec: Exec
  send(msg: AgentToHub): boolean
  spawn?: SpawnControl
  clock?: Clock
  maxStreams?: number
}

interface Stream {
  pane: string
  proc: ControlProc
  prefix: Uint8Array
  decoder: TextDecoder
  pending: Uint8Array[]
  pendingBytes: number
  timer: unknown
  live: boolean
  cols: number
  rows: number
  refreshing: boolean
  again: boolean
  attached: (() => void) | undefined
  inputs: Promise<unknown>
  exited: boolean
}

const startsWith = (line: Uint8Array, prefix: Uint8Array) => line.length >= prefix.length && prefix.every((b, i) => line[i] === b)

const concat = (parts: Uint8Array[], total: number) => {
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const encoder = new TextEncoder()

export class TermStreams {
  private readonly streams = new Map<string, Stream>()
  private readonly clock: Clock
  private readonly spawn: SpawnControl

  constructor(private readonly deps: TermStreamsDeps) {
    this.clock = deps.clock ?? realClock
    this.spawn = deps.spawn ?? controlSpawner()
  }

  get size(): number {
    return this.streams.size
  }

  private get limit(): number {
    return this.deps.maxStreams ?? TERM_MAX_STREAMS
  }

  async open(pane: string, streamId: string): Promise<TermView | undefined> {
    if (this.streams.has(streamId)) throw new Error('stream exists')
    if (this.streams.size >= this.limit) throw new Error('too many streams')
    const info = await this.deps.exec(['tmux', 'display', '-p', '-t', pane, '#{pane_id} #{session_id}'])
    const [paneId, session] = info.out.trim().split(' ')
    if (info.code !== 0 || !paneId || !session) return undefined
    if (this.streams.size >= this.limit) throw new Error('too many streams')
    const proc = this.spawn(session)
    let onAttach: () => void = () => undefined
    const attached = new Promise<void>((resolve) => {
      onAttach = resolve
    })
    const s: Stream = {
      pane: paneId,
      proc,
      prefix: encoder.encode(`%output ${paneId} `),
      decoder: new TextDecoder(),
      pending: [],
      pendingBytes: 0,
      timer: undefined,
      live: false,
      cols: 0,
      rows: 0,
      refreshing: false,
      again: false,
      attached: onAttach,
      inputs: Promise.resolve(),
      exited: false,
    }
    this.streams.set(streamId, s)
    const markExited = () => {
      s.exited = true
    }
    proc.exited.then(markExited, markExited)
    void this.read(streamId, s)
    return this.attach(streamId, s, attached)
  }

  private async attach(streamId: string, s: Stream, attached: Promise<void>): Promise<TermView> {
    try {
      await this.within(attached, TERM_ATTACH_TIMEOUT_MS)
      s.live = true
      const view = await this.view(s)
      if (!view) throw new Error('pane gone')
      s.cols = view.cols
      s.rows = view.rows
      return view
    } catch (e) {
      this.close(streamId)
      throw e
    }
  }

  input(streamId: string, data: string): Promise<{ ok: boolean }> {
    const s = this.streams.get(streamId)
    if (!s) return Promise.resolve({ ok: false })
    if (encoder.encode(data).length > TERM_INPUT_MAX) return Promise.reject(new Error('input too long'))
    const run = async () => ({ ok: (await this.deps.exec(['tmux', 'send-keys', '-t', s.pane, '-H', ...hexArgs(data)])).code === 0 })
    const next = s.inputs.then(run, run)
    s.inputs = next
    return next
  }

  close(streamId: string): void {
    const s = this.streams.get(streamId)
    if (!s) return
    this.streams.delete(streamId)
    this.clock.clearTimeout(s.timer)
    this.detach(s)
  }

  closeAll(): void {
    for (const id of [...this.streams.keys()]) this.close(id)
  }

  private detach(s: Stream): void {
    try {
      s.proc.write('detach-client\n')
    } catch {
      s.proc.kill()
      return
    }
    this.clock.setTimeout(() => {
      if (!s.exited) s.proc.kill()
    }, TERM_DETACH_KILL_MS)
  }

  private within(p: Promise<void>, ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const t = this.clock.setTimeout(() => {
        reject(new Error('control client did not attach'))
      }, ms)
      void p.then(() => {
        this.clock.clearTimeout(t)
        resolve()
      })
    })
  }

  private async view(s: Stream): Promise<TermView | undefined> {
    const [shot, info] = await Promise.all([
      this.deps.exec(['tmux', 'capture-pane', '-p', '-e', '-N', '-t', s.pane]),
      this.deps.exec(['tmux', 'display', '-p', '-t', s.pane, '#{cursor_x} #{cursor_y} #{pane_width} #{pane_height} #{alternate_on}']),
    ])
    if (shot.code !== 0 || info.code !== 0) return undefined
    const [cursorX, cursorY, cols, rows, alternate] = info.out.trim().split(' ').map(Number)
    if (cursorX === undefined || cursorY === undefined || !cols || !rows || [cursorX, cursorY, cols, rows].some((n) => Number.isNaN(n))) return undefined
    const text = shot.out.endsWith('\n') ? shot.out.slice(0, -1) : shot.out
    return { cols, rows, cursorX, cursorY, snapshot: alternate === 1 ? ALTERNATE_SCREEN + text : text }
  }

  private async read(id: string, s: Stream): Promise<void> {
    let rest: Uint8Array = new Uint8Array(0)
    try {
      for await (const chunk of s.proc.stdout) {
        const buf = rest.length ? concat([rest, chunk], rest.length + chunk.length) : chunk
        let start = 0
        for (let nl = buf.indexOf(10, start); nl >= 0; nl = buf.indexOf(10, start)) {
          this.line(id, s, buf.subarray(start, nl))
          start = nl + 1
        }
        rest = buf.slice(start)
      }
    } catch {
      this.end(id, s)
      return
    }
    this.end(id, s)
  }

  private line(id: string, s: Stream, line: Uint8Array): void {
    if (s.attached) {
      s.attached()
      s.attached = undefined
    }
    if (startsWith(line, s.prefix)) {
      this.output(id, s, unescapeOutput(line.subarray(s.prefix.length)))
      return
    }
    const text = new TextDecoder().decode(line)
    if (text === '%exit' || text.startsWith('%exit ')) this.end(id, s)
    else if (text.startsWith('%layout-change ') || text.startsWith('%window-close ') || text.startsWith('%unlinked-window-close ')) void this.refresh(id, s)
  }

  private output(id: string, s: Stream, data: Uint8Array): void {
    if (!s.live || !data.length) return
    s.pending.push(data)
    s.pendingBytes += data.length
    if (s.pendingBytes >= TERM_BATCH_BYTES) this.flush(s, id)
    else
      s.timer ??= this.clock.setTimeout(() => {
        this.flush(s, id)
      }, TERM_FLUSH_MS)
  }

  private flush(s: Stream, id: string): void {
    this.clock.clearTimeout(s.timer)
    s.timer = undefined
    if (!s.pendingBytes) return
    const all = concat(s.pending, s.pendingBytes)
    s.pending = []
    s.pendingBytes = 0
    for (let at = 0; at < all.length; at += TERM_BATCH_BYTES) {
      const data = s.decoder.decode(all.subarray(at, at + TERM_BATCH_BYTES), { stream: true })
      if (data) this.deps.send({ type: 'termData', streamId: id, data })
    }
  }

  private async refresh(id: string, s: Stream): Promise<void> {
    if (s.refreshing) {
      s.again = true
      return
    }
    s.refreshing = true
    try {
      do {
        s.again = false
        const view = await this.view(s)
        if (this.streams.get(id) !== s) return
        if (!view) {
          this.end(id, s)
          return
        }
        if (view.cols === s.cols && view.rows === s.rows) continue
        s.cols = view.cols
        s.rows = view.rows
        s.pending = []
        s.pendingBytes = 0
        s.decoder = new TextDecoder()
        this.deps.send({ type: 'termReset', streamId: id, ...view })
      } while (this.refreshRequested(s))
    } finally {
      s.refreshing = false
    }
  }

  private refreshRequested(s: Stream): boolean {
    return s.again
  }

  private end(id: string, s: Stream): void {
    if (this.streams.get(id) !== s) return
    this.flush(s, id)
    this.streams.delete(id)
    this.deps.send({ type: 'termEnd', streamId: id })
    this.detach(s)
  }
}
