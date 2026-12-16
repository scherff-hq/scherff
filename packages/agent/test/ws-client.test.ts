import { afterEach, describe, expect, test } from 'bun:test'
import { BACKOFF_MS, CLOSE_CODES, PING_INTERVAL_MS, type AgentToHub, type HubToAgent } from '@scherff/protocol'
import { WsClientTransport, type WsClientOptions } from '../src/index'
import { startHubDouble, startHubDoubleOnPort, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function hub(options: Parameters<typeof startHubDouble>[0] = {}): HubDouble {
  const double = startHubDouble(options)
  cleanups.push(() => {
    double.stop()
  })
  return double
}

function client(url: string, over: Partial<WsClientOptions> = {}) {
  const errors: unknown[] = []
  const closes: { code: number; reason: string }[] = []
  let opens = 0
  const ws = new WsClientTransport({
    url,
    token: 'secret',
    backoffMs: [20, 40],
    onError: (e) => errors.push(e),
    ...over,
  })
  ws.onClose((r) => closes.push(r))
  ws.onOpen(() => {
    opens += 1
  })
  cleanups.push(() => {
    ws.close()
  })
  return { ws, errors, closes, opens: () => opens }
}

const usage: AgentToHub = { type: 'usage', entries: [] }

describe('connection', () => {
  test('connects with its bearer token and messages flow both ways', async () => {
    const h = hub()
    const { ws } = client(h.url)
    const atAgent: HubToAgent[] = []
    ws.onMessage((m) => atAgent.push(m))
    expect(ws.send(usage)).toBe(false)
    ws.start()
    await waitFor(() => h.connections.length === 1)
    expect(h.connections[0]?.authorization).toBe('Bearer secret')
    await waitFor(() => ws.open)
    expect(ws.send(usage)).toBe(true)
    h.connections[0]?.send({ type: 'hookReply', hookId: 'h1', response: { ok: true } })
    await waitFor(() => atAgent.length === 1)
    expect(atAgent[0]).toEqual({ type: 'hookReply', hookId: 'h1', response: { ok: true } })
    await waitFor(() => h.connections[0]?.received.length === 1)
  })

  test('an invalid frame is reported and dropped, and a malformed command is answered as unknown', async () => {
    const h = hub()
    const { ws, errors } = client(h.url)
    const atAgent: HubToAgent[] = []
    ws.onMessage((m) => atAgent.push(m))
    ws.start()
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'bogus' })
    h.connections[0]?.send({ type: 'command', requestId: 'r1', name: 'reboot', args: {} })
    await waitFor(() => h.connections[0]?.of('result').length === 1)
    expect(h.connections[0]?.of('result')[0]).toMatchObject({ requestId: 'r1', ok: false, error: { code: 'unknown_command' } })
    expect(atAgent).toEqual([])
    expect(errors.length).toBe(2)
  })

  test('a bad token keeps retrying with growing delays and never opens', async () => {
    const h = hub({ token: 'right' })
    const { ws, errors } = client(h.url, { backoffMs: [20, 300] })
    const started = Date.now()
    ws.start()
    await waitFor(() => h.rejected >= 3)
    expect(Date.now() - started).toBeGreaterThanOrEqual(300)
    expect(ws.open).toBe(false)
    expect(h.connections).toHaveLength(0)
    expect(errors.length).toBeGreaterThanOrEqual(2)
  })

  test('the default backoff starts at the protocol value', () => {
    expect(BACKOFF_MS[0]).toBe(1_000)
  })
})

describe('reconnect', () => {
  test('reconnects after the hub drops it and reports the close', async () => {
    const h = hub()
    const { ws, closes, opens } = client(h.url)
    ws.start()
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.close(4000, 'test')
    await waitFor(() => h.connections.length === 2)
    await waitFor(() => opens() === 2)
    expect(closes.map((c) => c.code)).toEqual([4000])
    expect(h.connections[0]?.open).toBe(false)
    expect(h.connections[1]?.open).toBe(true)
  })

  test('reconnects when the hub comes back on the same port', async () => {
    const first = startHubDouble()
    const { ws } = client(first.url)
    ws.start()
    await waitFor(() => first.connections.length === 1)
    first.stop()
    await waitFor(() => !ws.open)
    const again = await startHubDoubleOnPort(first.port)
    cleanups.push(() => {
      again.stop()
    })
    await waitFor(() => again.connections.length === 1)
    await waitFor(() => ws.open)
  })

  test('a closed client does not reconnect and cannot send', async () => {
    const h = hub()
    const { ws } = client(h.url)
    ws.start()
    await waitFor(() => h.connections.length === 1)
    ws.close()
    expect(ws.send(usage)).toBe(false)
    await Bun.sleep(150)
    expect(h.connections).toHaveLength(1)
    await waitFor(() => h.connections[0]?.open === false)
  })
})

describe('keepalive', () => {
  test('the default ping interval is the protocol value', () => {
    expect(PING_INTERVAL_MS).toBe(30_000)
  })

  test('pongs keep the connection open', async () => {
    const h = hub()
    const { ws, closes } = client(h.url, { pingIntervalMs: 200 })
    ws.start()
    await waitFor(() => h.connections.length === 1)
    await Bun.sleep(900)
    expect(ws.open).toBe(true)
    expect(closes).toEqual([])
    expect(h.connections).toHaveLength(1)
  })

  test('two missed pongs close the connection with the pong timeout code and reconnect', async () => {
    const h = hub({ answerPings: false })
    const { ws, closes } = client(h.url, { pingIntervalMs: 200, backoffMs: [200] })
    ws.start()
    await waitFor(() => closes.length === 1)
    expect(closes[0]?.code).toBe(CLOSE_CODES.pongTimeout)
    await waitFor(() => h.upgrades === 2)
  })

  test('a ping from the hub is answered with a pong', async () => {
    const h = hub()
    const { ws } = client(h.url)
    ws.start()
    await waitFor(() => h.connections.length === 1)
    const atAgent: HubToAgent[] = []
    ws.onMessage((m) => atAgent.push(m))
    h.connections[0]?.send({ type: 'ping', id: 7 })
    await waitFor(() => h.connections[0]?.of('pong').length === 1)
    expect(h.connections[0]?.of('pong')[0]).toEqual({ type: 'pong', id: 7 })
    expect(atAgent).toEqual([])
  })
})

describe('protocol mismatch', () => {
  test.each(['older', 'newer'])('a hub that closes with the protocol mismatch code (%s) is not retried and the error says why', async (reason) => {
    const h = hub()
    const { ws, errors } = client(h.url)
    ws.start()
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.close(CLOSE_CODES.protocolMismatch, reason)
    await waitFor(() => errors.length === 1)
    expect(String(errors[0])).toContain(reason)
    expect(String(errors[0])).toMatch(/protocol/)
    await Bun.sleep(200)
    expect(h.upgrades).toBe(1)
    expect(ws.open).toBe(false)
  })
})
