import { describe, expect, test } from 'bun:test'
import { BridgeCore, parseSessionName, SEND_FILE_TIMEOUT_MS, type BridgeDeps, type WebSocketLike } from '../src/index'
import { noop } from './support/sessions'

class FakeWs implements WebSocketLike {
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: ((e?: { code?: number }) => void) | null = null
  onerror: (() => void) | null = null
  send(d: string): void {
    this.sent.push(d)
  }
  close = noop

  open(): void {
    this.onopen?.()
  }
  receive(msg: object): void {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
  closeWith(code?: number): void {
    this.onclose?.(code === undefined ? undefined : { code })
  }
  last(): Record<string, unknown> {
    return JSON.parse(this.sent.at(-1) ?? 'null') as Record<string, unknown>
  }
}

function setup(over: Partial<BridgeDeps> = {}) {
  const sockets: FakeWs[] = []
  const notes: { method: string; params: object }[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const core = new BridgeCore({
    connect: () => {
      const w = new FakeWs()
      sockets.push(w)
      return w
    },
    notify: (method, params) => {
      notes.push({ method, params })
      return Promise.resolve()
    },
    tag: 't1',
    cwd: '/tmp/x',
    branch: 'main',
    name: 'tracker',
    pid: 4242,
    clock: { now: () => Date.UTC(2026, 11, 15, 15, 6, 12) },
    timeZone: 'Europe/Istanbul',
    setTimer: (fn, ms) => {
      timers.push({ fn, ms })
    },
    ...over,
  })
  const at = (i: number): FakeWs => {
    const ws = sockets[i]
    if (!ws) throw new Error(`no socket ${String(i)}`)
    return ws
  }
  return { core, sockets, notes, timers, at }
}

describe('BridgeCore', () => {
  test('sends hello first and omits unset fields', () => {
    const { core, at } = setup()
    core.start()
    at(0).open()
    expect(JSON.parse(at(0).sent[0] ?? '')).toEqual({ type: 'hello', tag: 't1', cwd: '/tmp/x', name: 'tracker', branch: 'main', pid: 4242 })
    const bare = setup({ name: undefined, branch: undefined, pid: undefined, pane: '%7', account: 'a2' })
    bare.core.start()
    bare.at(0).open()
    expect(JSON.parse(bare.at(0).sent[0] ?? '')).toEqual({ type: 'hello', tag: 't1', cwd: '/tmp/x', pane: '%7', account: 'a2' })
  })

  test('inbound becomes a channel notification', () => {
    const { core, at, notes } = setup()
    core.start()
    at(0).open()
    at(0).receive({ type: 'inbound', text: 'hi' })
    expect(notes).toEqual([
      { method: 'notifications/claude/channel', params: { content: 'hi', meta: { delivered: '2026-12-15T18:06:12+03:00', tz: 'Europe/Istanbul' } } },
    ])
  })

  test('each inbound carries the time it is delivered', () => {
    let now = Date.UTC(2026, 11, 15, 15, 6, 12)
    const { core, at, notes } = setup({ clock: { now: () => now } })
    core.start()
    at(0).open()
    at(0).receive({ type: 'inbound', text: 'one' })
    now += 90_000
    at(0).receive({ type: 'inbound', text: 'two' })
    const delivered = notes.map((n) => (n.params as { meta: { delivered: string } }).meta.delivered)
    expect(delivered).toEqual(['2026-12-15T18:06:12+03:00', '2026-12-15T18:07:42+03:00'])
  })

  test('a verdict becomes a permission notification with a lower-case id', () => {
    const { core, at, notes } = setup()
    core.start()
    at(0).open()
    at(0).receive({ type: 'verdict', request_id: 'ABCDE', behavior: 'allow' })
    expect(notes).toEqual([{ method: 'notifications/claude/channel/permission', params: { request_id: 'abcde', behavior: 'allow' } }])
  })

  test('invalid and unknown frames are ignored', () => {
    const { core, at, notes } = setup()
    core.start()
    at(0).open()
    at(0).onmessage?.({ data: 'not json' })
    at(0).receive({ type: 'mystery' })
    at(0).receive({ type: 'inbound' })
    expect(notes).toEqual([])
  })

  test('a failing notification does not throw', async () => {
    const { core, at } = setup({ notify: () => Promise.reject(new Error('x')) })
    core.start()
    at(0).open()
    at(0).receive({ type: 'inbound', text: 'hi' })
    await Bun.sleep(5)
  })

  test('a permission request is forwarded to the agent', () => {
    const { core, at } = setup()
    core.start()
    at(0).open()
    core.onPermissionRequest({ request_id: 'r', tool_name: 'Bash', description: 'd', input_preview: 'p' })
    expect(at(0).last()).toEqual({ type: 'permission_request', request_id: 'r', tool_name: 'Bash', description: 'd', input_preview: 'p' })
  })

  test('reconnects after close with backoff and sends hello again', () => {
    const { core, at, sockets, timers } = setup()
    core.start()
    at(0).open()
    at(0).closeWith()
    expect(timers.map((t) => t.ms)).toEqual([1000])
    timers[0]?.fn()
    expect(sockets.length).toBe(2)
    at(1).closeWith()
    expect(timers.map((t) => t.ms)).toEqual([1000, 2000])
    timers[1]?.fn()
    at(2).closeWith()
    timers[2]?.fn()
    at(3).closeWith()
    expect(timers.map((t) => t.ms)).toEqual([1000, 2000, 5000, 5000])
    timers[3]?.fn()
    at(4).open()
    expect((JSON.parse(at(4).sent[0] ?? '') as { type: string }).type).toBe('hello')
    at(4).closeWith()
    expect(timers[4]?.ms).toBe(1000)
  })

  test('a connect that throws schedules a retry and succeeds later', () => {
    let calls = 0
    const sockets: FakeWs[] = []
    const { core, timers } = setup({
      connect: () => {
        if (calls++ === 0) throw new Error('boom')
        const w = new FakeWs()
        sockets.push(w)
        return w
      },
    })
    expect(() => {
      core.start()
    }).not.toThrow()
    expect(timers.map((t) => t.ms)).toEqual([1000])
    timers[0]?.fn()
    sockets[0]?.open()
    expect((JSON.parse(sockets[0]?.sent[0] ?? '') as { type: string }).type).toBe('hello')
  })
})

describe('parseSessionName', () => {
  test('reads -n and --name', () => {
    expect(parseSessionName(['-n', 'tracker'])).toBe('tracker')
    expect(parseSessionName(['--name', 'x'])).toBe('x')
    expect(parseSessionName([])).toBeUndefined()
    expect(parseSessionName(['-n'])).toBeUndefined()
  })
})

describe('BridgeCore rejection', () => {
  const reject = (w: FakeWs) => {
    w.open()
    w.closeWith(1008)
  }

  test('three policy closes in a row stop reconnecting, with normal backoff between', () => {
    const { core, at, sockets, timers } = setup()
    core.start()
    reject(at(0))
    timers[0]?.fn()
    reject(at(1))
    timers[1]?.fn()
    reject(at(2))
    expect(timers.map((t) => t.ms)).toEqual([1000, 2000])
    expect(sockets).toHaveLength(3)
  })

  test('a policy close followed by a working connection keeps reconnecting', () => {
    const { core, at, sockets, timers } = setup()
    core.start()
    reject(at(0))
    timers[0]?.fn()
    reject(at(1))
    timers[1]?.fn()
    at(2).open()
    at(2).receive({ type: 'inbound', text: 'hi' })
    at(2).closeWith(1006)
    expect(timers.at(-1)?.ms).toBe(1000)
    timers.at(-1)?.fn()
    reject(at(3))
    timers.at(-1)?.fn()
    reject(at(4))
    expect(timers).toHaveLength(5)
    timers.at(-1)?.fn()
    expect(sockets).toHaveLength(6)
  })

  test('another close after open resets the rejection count', () => {
    const { core, at, sockets, timers } = setup()
    core.start()
    reject(at(0))
    timers[0]?.fn()
    reject(at(1))
    timers[1]?.fn()
    at(2).open()
    at(2).closeWith(1000)
    timers[2]?.fn()
    reject(at(3))
    timers[3]?.fn()
    reject(at(4))
    timers[4]?.fn()
    expect(sockets).toHaveLength(6)
  })

  test('a third policy close after an error cancels the pending reconnect', () => {
    const { core, at, sockets, timers } = setup()
    core.start()
    reject(at(0))
    timers[0]?.fn()
    reject(at(1))
    timers[1]?.fn()
    at(2).open()
    at(2).onerror?.()
    at(2).closeWith(1008)
    timers[2]?.fn()
    expect(sockets).toHaveLength(3)
  })
})

describe('send_file', () => {
  test('sends the path to the agent and resolves with its result; a timeout fails it', async () => {
    const { core, at, timers } = setup()
    core.start()
    at(0).open()
    const pending = core.sendFile('/tmp/x/chart.png', 'chart')
    const msg = at(0).last()
    expect(msg).toMatchObject({ type: 'send_file', path: '/tmp/x/chart.png', caption: 'chart' })
    at(0).receive({ type: 'send_file_result', id: msg.id, ok: true })
    expect(await pending).toEqual({ ok: true })
    const slow = core.sendFile('/tmp/x/a.pdf')
    expect(timers.at(-1)?.ms).toBe(SEND_FILE_TIMEOUT_MS)
    timers.at(-1)?.fn()
    expect(await slow).toEqual({ ok: false, error: 'internal' })
  })

  test('a result with an error carries the code', async () => {
    const { core, at } = setup()
    core.start()
    at(0).open()
    const pending = core.sendFile('/tmp/x/a.png')
    at(0).receive({ type: 'send_file_result', id: at(0).last().id, ok: false, error: 'cwd_refused' })
    expect(await pending).toEqual({ ok: false, error: 'cwd_refused' })
  })

  test('without an agent connection it fails at once', async () => {
    const { core } = setup()
    expect(await core.sendFile('/tmp/x/a.png')).toEqual({ ok: false, error: 'session_not_connected' })
  })
})

describe('handoff', () => {
  test('sends the note path and resolves with the matching result', async () => {
    const { core, at } = setup()
    core.start()
    at(0).open()
    const pending = core.handoff('/tmp/n.md')
    const msg = at(0).last()
    expect(msg).toMatchObject({ type: 'handoff', notePath: '/tmp/n.md' })
    at(0).receive({ type: 'handoff_result', id: 'other', ok: false, error: 'internal' })
    at(0).receive({ type: 'handoff_result', id: msg.id, ok: true, title: 'w 2' })
    expect(await pending).toEqual({ ok: true, title: 'w 2' })
  })

  test('a pending handoff fails when the agent socket goes away', async () => {
    const { core, at } = setup()
    core.start()
    at(0).open()
    const pending = core.handoff('/tmp/n.md')
    at(0).closeWith(1006)
    expect(await pending).toEqual({ ok: false, error: 'internal' })
  })

  test('without an agent connection it fails at once', async () => {
    const { core } = setup()
    expect(await core.handoff('/tmp/n.md')).toEqual({ ok: false, error: 'session_not_connected' })
  })
})
