import { describe, expect, test } from 'bun:test'
import type { AgentToHub } from '@scherff/protocol'
import {
  TERM_BATCH_BYTES,
  TERM_DETACH_KILL_MS,
  TERM_FLUSH_MS,
  TermStreams,
  hexArgs,
  unescapeOutput,
  type Clock,
  type ControlProc,
  type ExecResult,
} from '../src/index'
import { nth, rejection } from './support/exec'

class FakeClock implements Clock {
  t = 0
  private timers = new Map<number, { at: number; fn: () => void }>()
  private n = 0
  now = () => this.t
  setTimeout(fn: () => void, ms: number) {
    this.timers.set(++this.n, { at: this.t + ms, fn })
    return this.n
  }
  clearTimeout(h: unknown) {
    this.timers.delete(h as number)
  }
  async advance(ms: number) {
    const to = this.t + ms
    for (;;) {
      const next = [...this.timers.entries()].filter(([, v]) => v.at <= to).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      this.timers.delete(next[0])
      this.t = next[1].at
      next[1].fn()
      await tick()
    }
    this.t = to
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const enc = new TextEncoder()

class FakeProc implements ControlProc {
  written: string[] = []
  killed = false
  private ctl!: ReadableStreamDefaultController<Uint8Array>
  private done!: () => void
  exited = new Promise<unknown>((r) => {
    this.done = () => {
      r(0)
    }
  })
  stdout = (async function* (s: ReadableStream<Uint8Array>) {
    yield* s as unknown as AsyncIterable<Uint8Array>
  })(
    new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctl = c
      },
    }),
  )
  write(text: string) {
    this.written.push(text)
  }
  kill() {
    this.killed = true
    this.finish()
  }
  push(raw: string | Uint8Array) {
    this.ctl.enqueue(typeof raw === 'string' ? enc.encode(raw) : raw)
  }
  finish() {
    this.done()
    try {
      this.ctl.close()
    } catch {
      return
    }
  }
}

type Calls = string[][]

function setup(over: { exec?: (cmd: string[]) => ExecResult } = {}) {
  const clock = new FakeClock()
  const sent: AgentToHub[] = []
  const calls: Calls = []
  const procs: FakeProc[] = []
  let size = '4 5 80 24 0'
  const state = {
    get size() {
      return size
    },
    set size(v: string) {
      size = v
    },
  }
  const exec = (cmd: string[]): Promise<ExecResult> => Promise.resolve(answer(cmd))
  const answer = (cmd: string[]): ExecResult => {
    calls.push(cmd)
    if (over.exec) return over.exec(cmd)
    if (cmd[1] === 'display' && cmd.at(-1) === '#{pane_id} #{session_id}') return { code: 0, out: '%7 $3\n' }
    if (cmd[1] === 'display') return { code: 0, out: `${size}\n` }
    if (cmd[1] === 'capture-pane') return { code: 0, out: 'line one\nline two\n' }
    return { code: 0, out: '' }
  }
  const streams = new TermStreams({
    exec,
    send: (m) => (sent.push(m), true),
    clock,
    spawn: () => {
      const p = new FakeProc()
      procs.push(p)
      queueMicrotask(() => {
        p.push('%begin 1 1 0\n%end 1 1 0\n')
      })
      return p
    },
  })
  return { streams, clock, sent, calls, procs, state }
}

const data = (sent: AgentToHub[]) => sent.filter((m) => m.type === 'termData').map((m) => (m as { type: 'termData'; data: string }).data)

describe('output decoding', () => {
  test('octal escapes and doubled backslashes become bytes', () => {
    expect([...unescapeOutput(enc.encode('a\\015\\012b\\134c\\\\d'))]).toEqual([97, 13, 10, 98, 92, 99, 92, 100])
    expect([...unescapeOutput(enc.encode('x\\9'))]).toEqual([120, 92, 57])
  })

  test('input is hex encoded per UTF-8 byte', () => {
    expect(hexArgs('a\x1b[Aé')).toEqual(['61', '1b', '5b', '41', 'c3', 'a9'])
  })
})

describe('TermStreams', () => {
  test('open resolves the pane, attaches ignoring size and returns the snapshot', async () => {
    const { streams, calls } = setup()
    const view = await streams.open('%3', 's1')
    expect(view).toEqual({ cols: 80, rows: 24, cursorX: 4, cursorY: 5, snapshot: 'line one\nline two' })
    expect(calls[0]).toEqual(['tmux', 'display', '-p', '-t', '%3', '#{pane_id} #{session_id}'])
    expect(calls.some((c) => c.slice(0, 5).join(' ') === 'tmux capture-pane -p -e -N')).toBe(true)
    expect(streams.size).toBe(1)
  })

  test('the alternate screen is entered before the snapshot', async () => {
    const { streams, state } = setup()
    state.size = '0 0 80 24 1'
    expect((await streams.open('%3', 's1'))?.snapshot.startsWith('\x1b[?1049h')).toBe(true)
  })

  test('a missing pane opens nothing', async () => {
    const { streams } = setup({ exec: () => ({ code: 1, out: '' }) })
    expect(await streams.open('%3', 's1')).toBeUndefined()
    expect(streams.size).toBe(0)
  })

  test('only output of our pane is forwarded, decoded and batched into one message per 16 ms', async () => {
    const { streams, clock, sent, procs } = setup()
    await streams.open('%3', 's1')
    nth(procs).push('%output %7 one\\015\\012\n%output %9 other pane\\015\\012\n%window-renamed @1 zsh\n%output %7 two\\015\\012\n')
    await tick()
    expect(sent).toEqual([])
    await clock.advance(TERM_FLUSH_MS)
    expect(sent).toEqual([{ type: 'termData', streamId: 's1', data: 'one\r\ntwo\r\n' }])
  })

  test('a multibyte character split across two lines is decoded whole', async () => {
    const { streams, clock, sent, procs } = setup()
    await streams.open('%3', 's1')
    nth(procs).push('%output %7 \\303\n')
    await tick()
    await clock.advance(TERM_FLUSH_MS)
    nth(procs).push('%output %7 \\251\\342\\202\n%output %7 \\254\n')
    await tick()
    await clock.advance(TERM_FLUSH_MS)
    expect(data(sent).join('')).toBe('é€')
  })

  test('a chunk boundary inside a line does not lose the line', async () => {
    const { streams, clock, sent, procs } = setup()
    await streams.open('%3', 's1')
    nth(procs).push('%output %7 he')
    await tick()
    nth(procs).push('llo\n')
    await tick()
    await clock.advance(TERM_FLUSH_MS)
    expect(data(sent)).toEqual(['hello'])
  })

  test('a burst over 64 KiB is flushed at once in pieces no larger than 64 KiB', async () => {
    const { streams, clock, sent, procs } = setup()
    await streams.open('%3', 's1')
    const line = `%output %7 ${'a'.repeat(30000)}\n`
    nth(procs).push(line + line + line + line)
    await tick()
    await tick()
    expect(data(sent).length).toBeGreaterThan(0)
    await clock.advance(TERM_FLUSH_MS)
    const sizes = data(sent).map((d) => d.length)
    expect(sizes.length).toBeGreaterThan(1)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(TERM_BATCH_BYTES)
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(120000)
  })

  test('a layout change with a new size sends a reset with a fresh snapshot, an unchanged size sends nothing', async () => {
    const { streams, sent, procs, state } = setup()
    await streams.open('%3', 's1')
    nth(procs).push('%layout-change @1 x\n')
    await tick()
    await tick()
    expect(sent).toEqual([])
    state.size = '1 2 100 30 0'
    nth(procs).push('%layout-change @1 y\n')
    await tick()
    await tick()
    expect(sent).toEqual([{ type: 'termReset', streamId: 's1', cols: 100, rows: 30, cursorX: 1, cursorY: 2, snapshot: 'line one\nline two' }])
  })

  test('%exit and a dying control client end the stream with a termEnd after the last output', async () => {
    const { streams, sent, procs } = setup()
    await streams.open('%3', 's1')
    nth(procs).push('%output %7 bye\n%exit\n')
    await tick()
    await tick()
    expect(sent.map((m) => m.type)).toEqual(['termData', 'termEnd'])
    expect(streams.size).toBe(0)
    const again = setup()
    await again.streams.open('%3', 's2')
    nth(again.procs).finish()
    await tick()
    await tick()
    expect(again.sent).toEqual([{ type: 'termEnd', streamId: 's2' }])
  })

  test('input sends the UTF-8 bytes as hex through send-keys -H, in order, and refuses more than 4096 bytes', async () => {
    const { streams, calls } = setup()
    await streams.open('%3', 's1')
    expect(await streams.input('s1', 'ls\r')).toEqual({ ok: true })
    expect(await streams.input('s1', 'é')).toEqual({ ok: true })
    const keys = calls.filter((c) => c[1] === 'send-keys')
    expect(keys).toEqual([
      ['tmux', 'send-keys', '-t', '%7', '-H', '6c', '73', '0d'],
      ['tmux', 'send-keys', '-t', '%7', '-H', 'c3', 'a9'],
    ])
    expect(await rejection(streams.input('s1', 'a'.repeat(4097)))).not.toBe('')
    expect(await streams.input('s1', 'a'.repeat(4096))).toEqual({ ok: true })
    expect(await streams.input('nope', 'a')).toEqual({ ok: false })
  })

  test('close detaches the control client and kills it only if it stays alive', async () => {
    const { streams, clock, procs } = setup()
    await streams.open('%3', 's1')
    streams.close('s1')
    expect(nth(procs).written).toEqual(['detach-client\n'])
    expect(streams.size).toBe(0)
    await clock.advance(TERM_DETACH_KILL_MS)
    expect(nth(procs).killed).toBe(true)
    const quick = setup()
    await quick.streams.open('%3', 's1')
    quick.streams.close('s1')
    nth(quick.procs).finish()
    await tick()
    await quick.clock.advance(TERM_DETACH_KILL_MS)
    expect(nth(quick.procs).killed).toBe(false)
  })

  test('at most 8 streams per agent and closeAll empties them', async () => {
    const { streams, procs } = setup()
    for (let i = 0; i < 8; i++) await streams.open('%3', `s${String(i)}`)
    expect(await rejection(streams.open('%3', 's8'))).toContain('too many streams')
    streams.closeAll()
    expect(streams.size).toBe(0)
    expect(procs.every((p) => p.written.includes('detach-client\n'))).toBe(true)
    await streams.open('%3', 's9')
  })
})
