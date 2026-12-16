import { describe, expect, test } from 'bun:test'
import { CLOSE_CODES, Listeners, memoryTransportPair } from '../src/index'

const settle = () => Bun.sleep(5)

function noop(): void {
  return undefined
}

describe('memory transport', () => {
  test('delivers validated messages both ways and drops invalid ones', async () => {
    const { hub, agent } = memoryTransportPair()
    const atHub: unknown[] = []
    const atAgent: unknown[] = []
    hub.onMessage((m) => atHub.push(m))
    agent.onMessage((m) => atAgent.push(m))
    agent.send({ type: 'mirror', tag: 't', events: [{ kind: 'text', text: 'x' }] })
    agent.send({ type: 'bogus' } as never)
    hub.send({ type: 'hookReply', hookId: 'h' })
    await settle()
    expect(atHub).toEqual([{ type: 'mirror', tag: 't', events: [{ kind: 'text', text: 'x' }] }])
    expect(atAgent).toEqual([{ type: 'hookReply', hookId: 'h' }])
  })

  test('close is seen on both ends with the code and stops delivery', () => {
    const { hub, agent } = memoryTransportPair()
    const closed: string[] = []
    hub.onClose((r) => closed.push(`hub:${String(r.code)}:${r.reason}`))
    agent.onClose((r) => closed.push(`agent:${String(r.code)}:${r.reason}`))
    hub.close(CLOSE_CODES.protocolMismatch, 'older')
    expect(closed.sort()).toEqual(['agent:4426:older', 'hub:4426:older'])
    expect(agent.send({ type: 'ping', id: 1 })).toBe(false)
    expect(hub.open).toBe(false)
  })

  test('an unknown command from the hub is answered with an unknown_command result', async () => {
    const { hub, agent } = memoryTransportPair()
    const atHub: unknown[] = []
    hub.onMessage((m) => atHub.push(m))
    agent.onMessage(noop)
    hub.send({ type: 'command', requestId: 'r1', name: 'nope', args: {} } as never)
    await settle()
    expect(atHub).toEqual([{ type: 'result', requestId: 'r1', ok: false, error: { code: 'unknown_command' } }])
  })

  test('messages are not delivered to an end that closed meanwhile', async () => {
    const { hub, agent } = memoryTransportPair()
    const atAgent: unknown[] = []
    agent.onMessage((m) => atAgent.push(m))
    hub.send({ type: 'ping', id: 1 })
    agent.close()
    await settle()
    expect(atAgent).toEqual([])
  })

  test('an unsubscribed listener no longer receives messages', async () => {
    const { hub, agent } = memoryTransportPair()
    const seen: unknown[] = []
    const off = agent.onMessage((m) => seen.push(m))
    off()
    hub.send({ type: 'ping', id: 1 })
    await settle()
    expect(seen).toEqual([])
  })
})

describe('close codes', () => {
  test('protocol mismatch is 4426 and distinct from the other codes', () => {
    expect(CLOSE_CODES.protocolMismatch).toBe(4426)
    const codes = Object.values(CLOSE_CODES).filter((c) => c !== CLOSE_CODES.protocolMismatch)
    expect(codes).not.toContain(4426)
  })
})

describe('listeners', () => {
  test('a throwing listener does not stop the others and is reported', () => {
    const l = new Listeners<number>()
    const got: number[] = []
    const errors: unknown[] = []
    l.add(() => {
      throw new Error('boom')
    })
    l.add((v) => got.push(v))
    l.emit(7, (e) => errors.push(e))
    expect(got).toEqual([7])
    expect(errors).toHaveLength(1)
  })
})
