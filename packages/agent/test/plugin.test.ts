import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { PLUGIN_PAYLOAD_MAX_BYTES } from '@scherff/protocol'
import { createAgent, type AgentPlugin, type PluginContext } from '../src/index'
import { agentExec, runAgent, testConfig, type RunningAgent } from './support/agent-run'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, shortDir, tempDir } from './support/sessions'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  cleanupDirs()
})

function hub(): HubDouble {
  const double = startHubDouble()
  cleanups.push(() => {
    double.stop()
  })
  return double
}

async function withPlugins(h: HubDouble, plugins: AgentPlugin[]): Promise<RunningAgent> {
  const run = await runAgent(h, { plugins })
  cleanups.push(() => run.stop())
  return run
}

interface Recorder extends AgentPlugin {
  ctx?: PluginContext
  received: { kind: string; payload: unknown }[]
  starts: number
  stops: number
}

function recorder(name: string, over: Partial<AgentPlugin> = {}): Recorder {
  const rec: Recorder = {
    name,
    received: [],
    starts: 0,
    stops: 0,
    start(ctx) {
      rec.starts += 1
      rec.ctx = ctx
    },
    receive(kind, payload) {
      rec.received.push({ kind, payload })
    },
    stop() {
      rec.stops += 1
    },
    ...over,
  }
  return rec
}

const readLog = (home: string): string => {
  try {
    return readFileSync(join(home, 'daemon.log'), 'utf8')
  } catch {
    return ''
  }
}

describe('plugin messages', () => {
  test('a plugin receives hub messages addressed to it and its replies reach the hub', async () => {
    const h = hub()
    const echo = recorder('echo', {
      receive(kind, payload) {
        echo.received.push({ kind, payload })
        expect(echo.ctx?.send('pong', { got: payload })).toBe(true)
      },
    })
    const other = recorder('other')
    await withPlugins(h, [echo, other])
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'echo', kind: 'ping', payload: { n: 1 } })
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    expect(echo.received).toEqual([{ kind: 'ping', payload: { n: 1 } }])
    expect(other.received).toEqual([])
    expect(h.connections[0]?.of('plugin')[0]).toEqual({ type: 'plugin', plugin: 'echo', kind: 'pong', payload: { got: { n: 1 } } })
  })

  test('a plugin may send on its own, not only in reply', async () => {
    const h = hub()
    const p = recorder('ticker')
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    expect(p.ctx?.send('tick', [1, 2])).toBe(true)
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    expect(h.connections[0]?.of('plugin')[0]).toMatchObject({ plugin: 'ticker', kind: 'tick', payload: [1, 2] })
  })

  test('a message for an unknown plugin is answered with the unknown_plugin error', async () => {
    const h = hub()
    const p = recorder('known')
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'ghost', kind: 'ping', payload: null })
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    expect(h.connections[0]?.of('plugin')[0]).toEqual({
      type: 'plugin',
      plugin: 'ghost',
      kind: 'error',
      payload: { code: 'unknown_plugin', params: { plugin: 'ghost' } },
    })
    expect(p.received).toEqual([])
  })

  test('without any plugin installed every plugin message is answered with unknown_plugin', async () => {
    const h = hub()
    await withPlugins(h, [])
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'echo', kind: 'ping', payload: 1 })
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    expect(h.connections[0]?.of('plugin')[0]).toMatchObject({ kind: 'error', payload: { code: 'unknown_plugin' } })
  })

  test('a plugin without receive ignores hub messages without an error', async () => {
    const h = hub()
    const p = recorder('quiet')
    delete p.receive
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'quiet', kind: 'ping', payload: 1 })
    await Bun.sleep(100)
    expect(h.connections[0]?.of('plugin')).toEqual([])
  })
})

describe('sending', () => {
  test('send is false before the hub link is up and after it drops, true while it is open', async () => {
    const h = hub()
    const p = recorder('probe')
    const before: boolean[] = []
    p.start = (ctx) => {
      p.ctx = ctx
      before.push(ctx.send('early', 1))
    }
    await withPlugins(h, [p])
    expect(before).toEqual([false])
    await waitFor(() => h.connections.length === 1)
    expect(p.ctx?.send('late', 1)).toBe(true)
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    h.connections[0]?.close(4000, 'gone')
    await waitFor(() => p.ctx?.send('down', 1) === false)
    expect(h.connections[0]?.of('plugin').map((m) => m.kind)).toEqual(['late'])
  })

  test('a payload over the limit is refused and a payload at the limit is sent', async () => {
    const h = hub()
    const p = recorder('big')
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    const overhead = new TextEncoder().encode(JSON.stringify('')).length
    const fits = 'x'.repeat(PLUGIN_PAYLOAD_MAX_BYTES - overhead)
    expect(p.ctx?.send('huge', `${fits}x`)).toBe(false)
    expect(p.ctx?.send('edge', fits)).toBe(true)
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    expect(h.connections[0]?.of('plugin')[0]?.kind).toBe('edge')
  })

  test('a payload that cannot be serialised is refused', async () => {
    const h = hub()
    const p = recorder('circle')
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(p.ctx?.send('loop', loop)).toBe(false)
    expect(p.ctx?.send('big', 10n)).toBe(false)
  })

  test('an empty kind is refused', async () => {
    const h = hub()
    const p = recorder('kind')
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    expect(p.ctx?.send('', 1)).toBe(false)
  })
})

describe('context', () => {
  test('a plugin gets the agent home, a clock and the account list', async () => {
    const h = hub()
    const p = recorder('ctx')
    const run = await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    expect(p.ctx?.home).toBe(run.home)
    expect(typeof p.ctx?.clock.now()).toBe('number')
    expect(p.ctx?.accounts()).toEqual([{ id: 'default', isDefault: true, email: 'me@example.com' }])
  })

  test('a plugin gets the provider command of the agent', async () => {
    const h = hub()
    const p = recorder('cmd')
    await withPlugins(h, [p])
    await waitFor(() => h.connections.length === 1)
    const command = p.ctx?.providerCommand('claude')
    expect(command?.cmd).toHaveLength(1)
    expect(command?.env.SCHERFF_TAG).toBeUndefined()
    expect(p.ctx?.providerCommand('claude', 'ghost')).toBeUndefined()
    expect(p.ctx?.providerCommand('other')).toBeUndefined()
  })
})

describe('lifecycle', () => {
  test('plugins start once with the agent and stop once when it stops', async () => {
    const h = hub()
    const a = recorder('a')
    const b = recorder('b')
    const run = await withPlugins(h, [a, b])
    expect([a.starts, b.starts]).toEqual([1, 1])
    expect([a.stops, b.stops]).toEqual([0, 0])
    await run.stop()
    await run.stop()
    expect([a.stops, b.stops]).toEqual([1, 1])
    expect(a.ctx?.send('after', 1)).toBe(false)
  })

  test('a plugin whose start throws is isolated: the agent runs, the others work, the error is logged, it is not stopped or routed', async () => {
    const h = hub()
    const bad = recorder('bad', {
      start() {
        throw new Error('boom at start')
      },
    })
    const good = recorder('good')
    const run = await withPlugins(h, [bad, good])
    await waitFor(() => h.connections.length === 1)
    expect(readLog(run.home)).toMatch(/plugin:bad .*boom at start/)
    h.connections[0]?.send({ type: 'plugin', plugin: 'good', kind: 'ping', payload: 1 })
    await waitFor(() => good.received.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'bad', kind: 'ping', payload: 1 })
    await waitFor(() => h.connections[0]?.of('plugin').length === 1)
    expect(h.connections[0]?.of('plugin')[0]).toMatchObject({ plugin: 'bad', kind: 'error', payload: { code: 'unknown_plugin' } })
    await run.stop()
    expect([bad.stops, good.stops]).toEqual([0, 1])
  })

  test('a plugin whose receive throws is logged and the agent keeps serving', async () => {
    const h = hub()
    const bad = recorder('bad', {
      receive() {
        throw new Error('boom at receive')
      },
    })
    const run = await withPlugins(h, [bad])
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'bad', kind: 'x', payload: 1 })
    await waitFor(() => readLog(run.home).includes('boom at receive'))
    h.connections[0]?.send({ type: 'command', requestId: 'c1', name: 'inbound', args: { tag: 'nope', text: 'hi' } })
    await waitFor(() => h.connections[0]?.of('result').some((m) => m.requestId === 'c1') === true)
  })

  test('a plugin whose stop throws does not keep the others from stopping', async () => {
    const h = hub()
    const bad = recorder('bad', {
      stop() {
        throw new Error('boom at stop')
      },
    })
    const good = recorder('good')
    const run = await withPlugins(h, [bad, good])
    await run.stop()
    expect(good.stops).toBe(1)
    expect(readLog(run.home)).toMatch(/plugin:bad .*boom at stop/)
  })

  test('onError of the context logs under the plugin scope', async () => {
    const h = hub()
    const p = recorder('noisy')
    const run = await withPlugins(h, [p])
    p.ctx?.onError(new Error('async trouble'))
    expect(readLog(run.home)).toMatch(/plugin:noisy .*async trouble/)
  })
})

describe('registration', () => {
  test.each(['Bad', '1x', 'a_b', '', 'x'.repeat(41)])('the plugin name %p is rejected when the agent is created', (name) => {
    const h = hub()
    expect(() =>
      createAgent({
        config: testConfig(h),
        home: shortDir(),
        plugins: [recorder(name)],
        runtime: { exec: agentExec, projectsDir: tempDir(), userHome: tempDir() },
      }),
    ).toThrow(/plugin name/)
  })

  test('two plugins with the same name are rejected when the agent is created', () => {
    const h = hub()
    expect(() =>
      createAgent({
        config: testConfig(h),
        home: shortDir(),
        plugins: [recorder('same'), recorder('same')],
        runtime: { exec: agentExec, projectsDir: tempDir(), userHome: tempDir() },
      }),
    ).toThrow(/duplicate plugin/)
  })
})
