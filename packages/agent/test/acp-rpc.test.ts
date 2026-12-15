import { describe, expect, test } from 'bun:test'
import { AcpConnection, AcpError, methodNotFound } from '../src/acp/rpc'
import { spawnChild } from '../src/acp/spawn'
import { fakeAcp, permissionRequest, pidAlive, trackSpawns, waitUntil, type FakeScript } from './support/acp'

const KILL_MS = 300

function open(script: FakeScript = {}, extra: { log?: string[]; stderrLines?: number; killMs?: number; maxLineLength?: number } = {}) {
  const fake = fakeAcp(script)
  const spawns = trackSpawns(spawnChild)
  const logged = extra.log ?? []
  const child = spawns.spawn(fake.cmd, {})
  const conn = new AcpConnection(child, {
    killMs: extra.killMs ?? KILL_MS,
    drainMs: 250,
    maxLineLength: extra.maxLineLength ?? 1_000_000,
    log: (line) => logged.push(line),
    ...(extra.stderrLines === undefined ? {} : { stderrLines: extra.stderrLines }),
  })
  return { fake, conn, child, logged }
}

const failure = async (promise: Promise<unknown>): Promise<AcpError> => {
  try {
    await promise
  } catch (e) {
    if (e instanceof AcpError) return e
    throw e
  }
  throw new Error('expected a rejection')
}

describe('AcpConnection requests', () => {
  test('matches a response to its request', async () => {
    const { conn } = open()
    const result = (await conn.request('initialize', { protocolVersion: 1 }, 5000)) as { protocolVersion: number }
    expect(result.protocolVersion).toBe(1)
    await conn.close()
  })

  test('answers out of order replies to the right callers', async () => {
    const { conn } = open({
      methods: {
        'session/prompt': { delayMs: 150, result: { stopReason: 'slow' } },
        'session/set_mode': { result: { which: 'fast' } },
      },
    })
    const slow = conn.request('session/prompt', {}, 5000)
    const fast = conn.request('session/set_mode', {}, 5000)
    expect(await fast).toEqual({ which: 'fast' })
    expect(await slow).toEqual({ stopReason: 'slow' })
    await conn.close()
  })

  test('an error reply rejects with the code, message and data', async () => {
    const { conn } = open({ methods: { 'session/new': { error: { code: -32000, message: 'Authentication required.', data: { why: 'x' } } } } })
    const e = await failure(conn.request('session/new', {}, 5000))
    expect(e.kind).toBe('rpc')
    expect(e.rpcCode).toBe(-32000)
    expect(e.message).toBe('Authentication required.')
    expect(e.data).toEqual({ why: 'x' })
    await conn.close()
  })

  test('a timeout rejects only that request and later replies are ignored', async () => {
    const { conn, logged } = open({
      methods: { 'session/prompt': { delayMs: 200, result: { stopReason: 'late' } }, 'session/set_mode': { result: { ok: true } } },
    })
    const slow = conn.request('session/prompt', {}, 50)
    const other = conn.request('session/set_mode', {}, 5000)
    expect((await failure(slow)).kind).toBe('timeout')
    expect(await other).toEqual({ ok: true })
    await waitUntil(() => logged.some((line) => line.includes('unknown')))
    expect(await conn.request('initialize', {}, 5000)).toBeDefined()
    await conn.close()
  })

  test('a null timeout waits as long as it takes', async () => {
    const { conn } = open({ methods: { 'session/prompt': { delayMs: 120, result: { stopReason: 'end_turn' } } } })
    expect(await conn.request('session/prompt', {}, null)).toEqual({ stopReason: 'end_turn' })
    await conn.close()
  })

  test('requests sent after close reject with provider_exited', async () => {
    const { conn } = open()
    await conn.close()
    expect((await failure(conn.request('initialize', {}, 1000))).kind).toBe('provider_exited')
  })
})

describe('AcpConnection messages from the agent', () => {
  test('notifications fan out to every listener in order and can be unsubscribed', async () => {
    const { conn } = open({
      methods: {
        'session/prompt': {
          before: [{ notify: { method: 'session/update', params: { n: 1 } } }, { notify: { method: 'session/update', params: { n: 2 } } }],
          result: { stopReason: 'end_turn' },
        },
      },
    })
    const first: unknown[] = []
    const second: unknown[] = []
    conn.onNotification((method, params) => first.push([method, params]))
    const off = conn.onNotification((_method, params) => second.push(params))
    off()
    await conn.request('session/prompt', {}, 5000)
    expect(first).toEqual([
      ['session/update', { n: 1 }],
      ['session/update', { n: 2 }],
    ])
    expect(second).toEqual([])
    await conn.close()
  })

  test('an agent request is answered by the handler and the answer reaches the agent', async () => {
    const { conn, fake } = open({ methods: { 'session/prompt': { before: [permissionRequest()], result: { stopReason: 'end_turn' } } } })
    const seen: unknown[] = []
    conn.onRequest((method, params) => {
      seen.push([method, params])
      return Promise.resolve({ outcome: { outcome: 'selected', optionId: 'allow_once' } })
    })
    await conn.request('session/prompt', {}, 5000)
    expect(seen).toHaveLength(1)
    const responses = fake.log().filter((entry) => entry.kind === 'response')
    expect(responses).toHaveLength(1)
    expect(responses[0]?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'allow_once' } })
    await conn.close()
  })

  test('an agent request without a handler is answered -32601', async () => {
    const { conn, fake } = open({
      methods: { 'session/prompt': { before: [{ request: { method: 'fs/read_text_file', params: { path: '/x' } } }], result: {} } },
    })
    await conn.request('session/prompt', {}, 5000)
    const response = fake.log().find((entry) => entry.kind === 'response')
    expect(response?.error).toMatchObject({ code: -32601 })
    await conn.close()
  })

  test('a handler that throws methodNotFound or any other error answers -32601 or -32603', async () => {
    const { conn, fake } = open({
      methods: {
        'session/prompt': {
          before: [{ request: { method: 'a/known', params: {} } }, { request: { method: 'b/boom', params: {} } }],
          result: {},
        },
      },
    })
    conn.onRequest((method) => {
      if (method === 'b/boom') return Promise.reject(new Error('boom'))
      return Promise.reject(methodNotFound(method))
    })
    await conn.request('session/prompt', {}, 5000)
    const codes = fake
      .log()
      .filter((entry) => entry.kind === 'response')
      .map((entry) => (entry.error as { code: number }).code)
    expect(codes).toEqual([-32601, -32603])
    await conn.close()
  })

  test('notify reaches the agent without an id', async () => {
    const { conn, fake } = open()
    conn.notify('session/cancel', { sessionId: 's' })
    await waitUntil(() => fake.notifications('session/cancel').length === 1)
    expect(fake.notifications('session/cancel')[0]?.params).toEqual({ sessionId: 's' })
    await conn.close()
  })

  test('a hung prompt is answered cancelled after the cancel notification', async () => {
    const { conn, fake } = open({ methods: { 'session/prompt': { hang: true } } })
    const turn = conn.request('session/prompt', {}, null)
    await waitUntil(() => fake.requests('session/prompt').length === 1)
    conn.notify('session/cancel', { sessionId: 's' })
    expect(await turn).toEqual({ stopReason: 'cancelled' })
    await conn.close()
  })
})

describe('AcpConnection framing', () => {
  test('replies split across chunks and written with CRLF are reassembled', async () => {
    const { conn } = open({ crlf: true, splitChars: 7, splitDelayMs: 2 })
    const result = (await conn.request('initialize', {}, 5000)) as { agentInfo: { name: string } }
    expect(result.agentInfo.name).toBe('fake-acp')
    await conn.close()
  })

  test('non json stdout lines are logged and skipped', async () => {
    const { conn, logged } = open({ junkLines: ['Loading extensions...', '{not json'] })
    expect(await conn.request('initialize', {}, 5000)).toBeDefined()
    expect(logged.filter((line) => line.includes('Loading extensions')).length).toBe(1)
    expect(logged.filter((line) => line.includes('{not json')).length).toBe(1)
    await conn.close()
  })

  test('json that is not a message is logged and skipped', async () => {
    const { conn, logged } = open({ junkLines: ['[1,2]', '{"foo":1}'] })
    expect(await conn.request('initialize', {}, 5000)).toBeDefined()
    expect(logged.length).toBeGreaterThanOrEqual(2)
    await conn.close()
  })
})

describe('AcpConnection oversized lines', () => {
  test('a stdout line over the limit is dropped and logged and the connection keeps working', async () => {
    const { conn, logged } = open({ junkLines: ['x'.repeat(5000), 'y'.repeat(7000)] }, { maxLineLength: 1000 })
    expect(await conn.request('initialize', {}, 5000)).toBeDefined()
    expect(await conn.request('session/new', {}, 5000)).toBeDefined()
    expect(logged.filter((line) => line.includes('dropped')).length).toBeGreaterThanOrEqual(1)
    expect(logged.join('\n')).not.toContain('xxxxxxxx')
    await conn.close()
  })
})

describe('AcpConnection stderr', () => {
  test('keeps only the last lines of a flood', async () => {
    const { conn } = open({ stderrFlood: 500 }, { stderrLines: 5 })
    await conn.request('initialize', {}, 5000)
    await waitUntil(() => conn.stderrTail().at(-1) === 'flood 499')
    expect(conn.stderrTail()).toEqual(['flood 495', 'flood 496', 'flood 497', 'flood 498', 'flood 499'])
    await conn.close()
  })

  test('a very long stderr line is clipped', async () => {
    const { conn } = open({ stderr: ['x'.repeat(5000)] })
    await conn.request('initialize', {}, 5000)
    await waitUntil(() => conn.stderrTail().length > 0)
    expect((conn.stderrTail()[0] ?? '').length).toBeLessThan(1000)
    await conn.close()
  })
})

describe('AcpConnection lifecycle', () => {
  test('a crash rejects every pending request with the exit code and stderr', async () => {
    const { conn, fake } = open({
      stderr: ['fatal: broken'],
      methods: { 'session/prompt': { hang: true }, 'session/set_mode': { hang: true }, 'session/set_model': { exit: 3, silent: true } },
    })
    const a = failure(conn.request('session/prompt', {}, null))
    const b = failure(conn.request('session/set_mode', {}, null))
    await waitUntil(() => fake.requests('session/set_mode').length === 1)
    const c = failure(conn.request('session/set_model', {}, null))
    for (const e of await Promise.all([a, b, c])) {
      expect(e.kind).toBe('provider_exited')
      expect(e.exitCode).toBe(3)
    }
    expect(conn.stderrTail()).toContain('fatal: broken')
    const info = await conn.exited
    expect(info.code).toBe(3)
    await conn.close()
  })

  test('the exit listener fires once with the exit info', async () => {
    const { conn } = open({ methods: { 'session/set_model': { exit: 4, silent: true } } })
    const seen: number[] = []
    conn.onExit((info) => seen.push(info.code))
    await failure(conn.request('session/set_model', {}, null))
    await conn.exited
    expect(seen).toEqual([4])
    await conn.close()
    expect(seen).toEqual([4])
  })

  test('a reply written just before the process exits is still delivered', async () => {
    const { conn } = open({ methods: { 'session/set_model': { result: { last: true }, exit: 0 } } })
    expect(await conn.request('session/set_model', {}, 5000)).toEqual({ last: true })
    await conn.close()
  })

  test('close kills the child, rejects pending with provider_exited and leaves no process', async () => {
    const { conn, child } = open({ methods: { 'session/prompt': { hang: true } } })
    await conn.request('initialize', {}, 5000)
    const pending = failure(conn.request('session/prompt', {}, null))
    expect(pidAlive(child.pid)).toBe(true)
    await conn.close()
    expect((await pending).kind).toBe('provider_exited')
    expect(pidAlive(child.pid)).toBe(false)
  })

  test('close escalates to SIGKILL when the child ignores SIGTERM', async () => {
    const { conn, child, fake } = open({ ignoreSigterm: true })
    await conn.request('initialize', {}, 5000)
    const started = Date.now()
    await conn.close()
    expect(Date.now() - started).toBeGreaterThanOrEqual(KILL_MS - 50)
    expect(fake.log().some((entry) => entry.kind === 'sigterm')).toBe(true)
    expect(pidAlive(child.pid)).toBe(false)
  })

  test('close is safe to call twice and after the child already exited', async () => {
    const { conn, child } = open({ methods: { 'session/set_model': { exit: 0, silent: true } } })
    await failure(conn.request('session/set_model', {}, null))
    await conn.close()
    await conn.close()
    expect(pidAlive(child.pid)).toBe(false)
  })
})
