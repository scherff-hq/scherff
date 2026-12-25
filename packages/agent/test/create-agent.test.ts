import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { CLOSE_CODES, PROTOCOL_VERSION } from '@scherff/protocol'
import { CLAUDE_MODELS } from '../src/claude/models'
import { localEndpoint } from '../src/index'
import { bridge, getSessions, hookBody, postHook, runAgent, type RunningAgent } from './support/agent-run'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs } from './support/sessions'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  cleanupDirs()
})

function hub(port?: number): HubDouble {
  const double = startHubDouble(port === undefined ? {} : { port })
  cleanups.push(() => {
    double.stop()
  })
  return double
}

async function running(h: HubDouble, options: Parameters<typeof runAgent>[1] = {}): Promise<RunningAgent> {
  const run = await runAgent(h, options)
  cleanups.push(() => run.stop())
  return run
}

const bridgeEvent = (conn: { received: { type: string }[] }, tag: string, connected?: boolean) =>
  conn.received.some((m) => {
    const msg = m as { type: string; event?: { kind: string; session?: { tag: string; connected: boolean } } }
    return (
      msg.type === 'sessionEvent' &&
      msg.event?.kind === 'bridge' &&
      msg.event.session?.tag === tag &&
      (connected === undefined || msg.event.session.connected === connected)
    )
  })

describe('announcing to the hub', () => {
  test('the first message is a hello with the protocol version, identity, favorites and accounts, followed by an accounts update', async () => {
    const h = hub()
    await running(h)
    await waitFor(() => h.connections[0]?.of('accounts').length === 1)
    const conn = h.connections[0]
    expect(conn?.authorization).toBe('Bearer secret')
    expect(conn?.received[0]?.type).toBe('hello')
    const hello = conn?.of('hello')[0]
    expect(hello?.protocol).toBe(PROTOCOL_VERSION)
    expect(hello?.machineId).toBe('laptop')
    expect(hello?.name).toBe('Laptop')
    expect(hello?.favorites).toEqual([{ label: 'demo', path: '/x/demo' }])
    expect(hello?.accounts).toEqual([{ id: 'default', isDefault: true, email: 'me@example.com', models: CLAUDE_MODELS }])
    expect(conn?.of('accounts')[0]?.accounts).toEqual([{ id: 'default', isDefault: true, email: 'me@example.com', models: CLAUDE_MODELS }])
  })

  test('a usage probe result is sent to the hub on connect', async () => {
    const h = hub()
    const usage = { fiveHour: { utilization: 12, resetsAt: '2030-01-01T00:00:00Z' } }
    await running(h, { runtime: { usageProbe: () => Promise.resolve(usage) } })
    await waitFor(() => (h.connections[0]?.of('usage').length ?? 0) > 0)
    expect(h.connections[0]?.of('usage').at(-1)?.entries).toEqual([{ accountId: 'default', usage }])
  })

  test('a provider with a usage block is declared with usage, listed with its account and probed through the usage exec', async () => {
    const h = hub()
    const calls: string[][] = []
    const acpUsageExec = (cmd: string[]) => (calls.push(cmd), Promise.resolve({ code: 1, out: 'Error: Please sign in to view account usage.' }))
    const usage = { cmd: ['agy', 'usage', '--json'], format: 'antigravity' }
    await running(h, { config: { providers: [{ id: 'gemini', label: 'Gemini', cmd: ['x'], usage }] }, runtime: { acpUsageExec } })
    await waitFor(() => (h.connections[0]?.of('usage').length ?? 0) > 0)
    const hello = h.connections[0]?.of('hello')[0]
    expect(hello?.providers.find((p) => p.id === 'gemini')?.capabilities.usage).toBe(true)
    expect(hello?.providerAccounts).toMatchObject([{ provider: 'gemini', id: 'default', isDefault: true }])
    await waitFor(() => h.connections[0]?.of('accounts').at(-1)?.providerAccounts?.[0]?.loggedIn === false)
    expect(calls).toEqual([['agy', 'usage', '--json']])
    expect(h.connections[0]?.of('usage').at(-1)?.providerEntries).toEqual([{ provider: 'gemini', accountId: 'default', missing: true }])
  })
})

describe('local sockets and the hub link', () => {
  test('a bridge, a hook and a command flow through the local socket and the hub link', async () => {
    const h = hub()
    const { home } = await running(h)
    await waitFor(() => h.connections.length === 1)
    const conn = h.connections[0]
    const b = await bridge(home, 'tag-a')
    await waitFor(() => conn !== undefined && bridgeEvent(conn, 'tag-a', true))
    const answer = postHook(home, hookBody('tag-a', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [] } }))
    await waitFor(() => conn?.of('sessionEvent').some((m) => m.event.kind === 'hook') === true)
    const hook = conn?.of('sessionEvent').find((m) => m.event.kind === 'hook')
    const hookId = hook?.event.kind === 'hook' ? hook.event.hookId : undefined
    expect(hookId).toBeDefined()
    conn?.send({ type: 'hookReply', hookId, response: { decision: 'ok' } })
    expect(await answer).toEqual({ decision: 'ok' })
    conn?.send({ type: 'command', requestId: 'c1', name: 'inbound', args: { tag: 'tag-a', text: 'hello there' } })
    await waitFor(() => b.received.length > 0)
    expect(b.received[0]).toEqual({ type: 'inbound', text: 'hello there' })
    await waitFor(() => conn?.of('result').some((m) => m.requestId === 'c1') === true)
    expect(conn?.of('result')[0]).toMatchObject({ ok: true })
    b.ws.close()
    await waitFor(() => conn !== undefined && bridgeEvent(conn, 'tag-a', false))
  })

  test('losing the hub link releases a waiting hook with empty output', async () => {
    const h = hub()
    const { home } = await running(h)
    await waitFor(() => h.connections.length === 1)
    await bridge(home, 'tag-b')
    await waitFor(() => h.connections[0]?.of('sessionEvent').length === 1)
    const answer = postHook(home, hookBody('tag-b', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }))
    await waitFor(() => h.connections[0]?.of('sessionEvent').some((m) => m.event.kind === 'hook') === true)
    h.connections[0]?.close(4000, 'gone')
    expect(await answer).toEqual({})
  })

  test('after the hub restarts the agent announces fresh state and serves commands on the new link', async () => {
    const first = startHubDouble()
    const { home } = await running(first)
    await waitFor(() => first.connections.length === 1)
    const b = await bridge(home, 'tag-c')
    await waitFor(() => first.connections[0]?.of('sessionEvent').length === 1)
    first.stop()
    const again = hub(first.port)
    await waitFor(() => again.connections[0]?.of('hello').length === 1)
    expect(again.connections[0]?.of('hello')[0]?.sessions.map((s) => s.tag)).toEqual(['tag-c'])
    again.connections[0]?.send({ type: 'command', requestId: 'c2', name: 'inbound', args: { tag: 'tag-c', text: 'again' } })
    await waitFor(() => b.received.length > 0)
    expect(b.received[0]).toEqual({ type: 'inbound', text: 'again' })
    await waitFor(() => again.connections[0]?.of('result').some((m) => m.requestId === 'c2' && m.ok) === true)
  })

  test('the local socket lists sessions with titles and statuses', async () => {
    const h = hub()
    const { home } = await running(h)
    await waitFor(() => h.connections.length === 1)
    await bridge(home, 'tag-d')
    await waitFor(() => h.connections[0]?.of('sessionEvent').length === 1)
    const list = await getSessions(home)
    expect(list.map((s) => ({ tag: s.tag, status: s.status, connected: s.connected }))).toEqual([{ tag: 'tag-d', status: 'idle', connected: true }])
    expect(list[0]?.title).toContain('demo')
  })
})

describe('protocol version mismatch', () => {
  test.each(['older', 'newer'])('a hub that rejects the protocol (%s) stops reconnection and the reason is logged', async (reason) => {
    const h = hub()
    const { home } = await running(h)
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.close(CLOSE_CODES.protocolMismatch, reason)
    await waitFor(() => readLog(home).includes(reason))
    expect(readLog(home)).toMatch(/hub .*protocol mismatch/)
    await Bun.sleep(1_300)
    expect(h.upgrades).toBe(1)
    const health = await fetch(localEndpoint(home).healthUrl, { unix: localEndpoint(home).socketPath })
    expect(await health.text()).toBe('ok')
  })
})

describe('stopping', () => {
  test('stop closes the hub link and removes the local socket', async () => {
    const h = hub()
    const { home, agent } = await running(h)
    await waitFor(() => h.connections.length === 1)
    await agent.stop()
    await waitFor(() => h.connections[0]?.open === false)
    await Bun.sleep(1_200)
    expect(h.connections).toHaveLength(1)
    expect(await fetch(localEndpoint(home).healthUrl, { unix: localEndpoint(home).socketPath }).catch(() => undefined)).toBeUndefined()
  })
})

function readLog(home: string): string {
  try {
    return readFileSync(join(home, 'daemon.log'), 'utf8')
  } catch {
    return ''
  }
}
