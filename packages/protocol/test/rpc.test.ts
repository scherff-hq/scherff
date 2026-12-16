import { afterEach, describe, expect, test } from 'bun:test'
import { AgentCommandError, RpcClient, RpcError, memoryTransportPair, serveCommands } from '../src/index'

const settle = () => Bun.sleep(5)

function noop(): void {
  return undefined
}

const failure = (p: Promise<unknown>): Promise<RpcError> =>
  p.then(
    () => {
      throw new Error('resolved')
    },
    (e: unknown) => e as RpcError,
  )

const realSetTimeout = globalThis.setTimeout
afterEach(() => {
  globalThis.setTimeout = realSetTimeout
})

describe('rpc', () => {
  test('results are correlated by requestId even out of order', async () => {
    const { hub, agent } = memoryTransportPair()
    const gates = new Map<string, (v: never) => void>()
    serveCommands(agent, {
      stop: () => new Promise<undefined>((r) => gates.set('stop', r)),
      inbound: () => new Promise<undefined>((r) => gates.set('inbound', r)),
      isDetached: () => new Promise<{ detached: boolean }>((r) => gates.set('isDetached', r)),
    })
    const rpc = new RpcClient(hub)
    const a = rpc.request('isDetached', { tag: 'a' })
    const b = rpc.request('stop', { tag: 'b' })
    await settle()
    gates.get('stop')?.(undefined as never)
    gates.get('isDetached')?.({ detached: true } as never)
    await b
    expect(await a).toEqual({ detached: true })
    expect(rpc.inFlight).toBe(0)
  })

  test('a thrown AgentCommandError comes back as a structured remote error', async () => {
    const { hub, agent } = memoryTransportPair()
    serveCommands(agent, {
      stop: () => {
        throw new AgentCommandError({ code: 'session_not_connected', params: { tag: 'a' } })
      },
    })
    const err = await failure(new RpcClient(hub).request('stop', { tag: 'a' }))
    expect(err).toBeInstanceOf(RpcError)
    expect(err.kind).toBe('remote')
    expect(err.error).toEqual({ code: 'session_not_connected', params: { tag: 'a' } })
  })

  test('any other thrown error becomes an internal error with the message as detail', async () => {
    const { hub, agent } = memoryTransportPair()
    serveCommands(agent, {
      stop: () => {
        throw new Error('disk on fire')
      },
    })
    const err = await failure(new RpcClient(hub).request('stop', { tag: 'a' }))
    expect(err.kind).toBe('remote')
    expect(err.error).toEqual({ code: 'internal', detail: 'disk on fire' })
  })

  test('a command without a handler is answered with not_implemented', async () => {
    const { hub, agent } = memoryTransportPair()
    serveCommands(agent, {})
    const err = await failure(new RpcClient(hub).request('stop', { tag: 'a' }))
    expect(err.error?.code).toBe('not_implemented')
  })

  test('timeout rejects and a late result is ignored', async () => {
    const { hub, agent } = memoryTransportPair()
    let release!: () => void
    serveCommands(agent, {
      stop: () =>
        new Promise<undefined>(
          (r) =>
            (release = () => {
              r(undefined)
            }),
        ),
    })
    const rpc = new RpcClient(hub, { timeoutMs: 20 })
    const err = await failure(rpc.request('stop', { tag: 'a' }))
    expect(err.kind).toBe('timeout')
    expect(rpc.inFlight).toBe(0)
    release()
    await settle()
    expect(rpc.inFlight).toBe(0)
  })

  test('closing the transport cancels pending requests', async () => {
    const { hub, agent } = memoryTransportPair()
    serveCommands(agent, {
      stop: () => new Promise<undefined>(noop),
      loginStart: () => new Promise<{ started: boolean }>(noop),
    })
    const rpc = new RpcClient(hub, { timeoutMs: 10_000 })
    const p = failure(rpc.request('stop', { tag: 'a' }))
    const q = failure(rpc.request('loginStart', {}))
    await settle()
    agent.close()
    expect((await p).kind).toBe('closed')
    expect((await q).kind).toBe('closed')
    expect(rpc.inFlight).toBe(0)
  })

  test('requests on a closed transport reject immediately', async () => {
    const { hub } = memoryTransportPair()
    hub.close()
    expect((await failure(new RpcClient(hub).request('stop', { tag: 'a' }))).kind).toBe('closed')
  })

  test('a send that fails rejects as unsent and leaves nothing pending', async () => {
    const { hub } = memoryTransportPair()
    const broken = { ...hub, open: true, send: () => false, onMessage: hub.onMessage.bind(hub), onClose: hub.onClose.bind(hub) }
    const rpc = new RpcClient(broken)
    expect((await failure(rpc.request('stop', { tag: 'a' }))).kind).toBe('unsent')
    expect(rpc.inFlight).toBe(0)
  })

  test('result with an unknown requestId is ignored', async () => {
    const { hub, agent } = memoryTransportPair()
    const rpc = new RpcClient(hub, { timeoutMs: 30 })
    const p = failure(rpc.request('stop', { tag: 'a' }))
    agent.send({ type: 'result', requestId: 'other', ok: true, data: 1 })
    expect((await p).kind).toBe('timeout')
  })

  test('void handler result is ok without data', async () => {
    const { hub, agent } = memoryTransportPair()
    serveCommands(agent, { loginCancel: () => undefined as never })
    expect(await new RpcClient(hub).request('loginCancel', {})).toBeUndefined()
  })

  test('the stop function detaches the server', async () => {
    const { hub, agent } = memoryTransportPair()
    const off = serveCommands(agent, { stop: () => undefined })
    off()
    const err = await failure(new RpcClient(hub, { timeoutMs: 20 }).request('stop', { tag: 'a' }))
    expect(err.kind).toBe('timeout')
  })
})

describe('rpc timeouts', () => {
  test('RpcClient uses the per-command timeout unless overridden', () => {
    const seen: number[] = []
    globalThis.setTimeout = ((fn: () => void, ms: number) => {
      seen.push(ms)
      return realSetTimeout(noop, 0)
    }) as typeof setTimeout
    const { hub } = memoryTransportPair()
    const rpc = new RpcClient(hub)
    void rpc.request('launch', { cwd: '/x', provider: 'claude' }).catch(noop)
    void rpc.request('switchAccount', { sessionId: 's', accountId: 'a' }).catch(noop)
    void rpc.request('stop', { tag: 't' }).catch(noop)
    void rpc.request('stop', { tag: 't' }, 5).catch(noop)
    void new RpcClient(hub, { timeoutMs: 7 }).request('launch', { cwd: '/x', provider: 'claude' }).catch(noop)
    globalThis.setTimeout = realSetTimeout
    expect(seen).toEqual([60_000, 75_000, 15_000, 5, 7])
    rpc.dispose()
  })
})
