import { describe, expect } from 'bun:test'
import type { CoreEvent } from '@scherff/sdk'
import { createEventBus, newUlid } from '../../src/index'
import { noop, rig, until } from '../support/helpers'
import { eachStore } from '../support/stores'

const DAY = 24 * 60 * 60 * 1000

describe('records publish', () => {
  eachStore('each message create, update and delete publishes one event with an increasing seq', async (env) => {
    const r = await rig(env)
    const c = await r.records.openConversation({ kind: 'control', title: 'c' })
    const m = await r.records.createMessage({ conversationId: c.id, author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'done' }] })
    await r.records.updateMessage(m.id, { notify: true })
    await r.records.deleteMessage(m.id)
    await r.records.closeConversation(c.id)
    const events = await r.store.events.after(0, 100)
    expect(events.map((e) => e.type)).toEqual(['conversation.opened', 'message.created', 'message.updated', 'message.deleted', 'conversation.closed'])
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5])
    expect(events[3]).toMatchObject({ id: m.id, conversationId: c.id })
    expect(events[1]).toMatchObject({ message: m, at: env.clock.now() })
  })
})

describe('records in parallel', () => {
  eachStore('concurrent creates, updates and publishes keep every row and every seq', async (env) => {
    const r = await rig(env)
    const c = await r.records.openConversation({ kind: 'control', title: 'c' })
    const created = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        r.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text: String(i) }] }),
      ),
    )
    await Promise.all([
      ...created.map((m) => r.records.updateMessage(m.id, { notify: true })),
      ...Array.from({ length: 40 }, () => r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })),
    ])
    expect(await r.store.messages.page(c.id, { limit: 100 })).toHaveLength(40)
    const events = await r.store.events.after(0, 500)
    expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 121 }, (_, i) => i + 1))
  })
})

describe('event bus', () => {
  eachStore('200 concurrent publishes leave no seq gap', async (env) => {
    const r = await rig(env)
    const published = await Promise.all(
      Array.from({ length: 200 }, () => r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })),
    )
    expect(published.map((e) => e.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1))
    const stored = await r.store.events.after(0, 500)
    expect(stored.map((e) => e.seq)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1))
    expect(published.map((e) => e.seq)).toEqual(published.map((_, i) => (published[0]?.seq ?? 0) + i))
  })

  eachStore('subscribe(0) replays what exists and then streams without duplicates', async (env) => {
    const r = await rig(env)
    for (let i = 0; i < 3; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    const seen: number[] = []
    const stop = r.bus.subscribe(0, (e) => {
      seen.push(e.seq)
    })
    for (let i = 0; i < 2; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => seen.length === 5)
    expect(seen).toEqual([1, 2, 3, 4, 5])
    stop()
    await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(seen).toHaveLength(5)
  })

  eachStore('a slow handler delays only itself and a failing one never stops its own stream', async (env) => {
    const r = await rig(env)
    const fast: number[] = []
    const failing: number[] = []
    r.bus.subscribe(0, () => new Promise<void>(() => undefined))
    r.bus.subscribe(0, (e) => {
      failing.push(e.seq)
      throw new Error('boom')
    })
    r.bus.subscribe(0, (e) => {
      fast.push(e.seq)
    })
    for (let i = 0; i < 3; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => fast.length === 3 && failing.length === 3)
    expect(r.logged.length).toBeGreaterThanOrEqual(3)
  })

  eachStore('a since older than the oldest kept seq yields one resync first', async (env) => {
    const r = await rig(env, { eventsDays: 1 })
    for (let i = 0; i < 3; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    env.clock.advance(2 * DAY)
    await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await r.store.sweep(env.clock.now())
    expect(r.bus.oldestSeq()).toBe(4)
    const seen: CoreEvent[] = []
    r.bus.subscribe(1, (e) => {
      seen.push(e)
    })
    await until(() => seen.length === 2)
    expect(seen.map((e) => e.type)).toEqual(['resync', 'message.deleted'])
    expect(seen.map((e) => e.seq)).toEqual([3, 4])
    const caughtUp: CoreEvent[] = []
    r.bus.subscribe(3, (e) => {
      caughtUp.push(e)
    })
    await until(() => caughtUp.length === 1)
    expect(caughtUp.map((e) => e.type)).toEqual(['message.deleted'])
  })

  eachStore('a new bus on a reopened store continues the seq', async (env) => {
    const first = await rig(env)
    await first.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await first.store.close()
    const second = await rig(env)
    const next = await second.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    expect(next.seq).toBe(2)
    expect(second.bus.oldestSeq()).toBe(1)
  })
})

describe('terminal events', () => {
  eachStore('term events reach live subscribers in order but are never stored and never take a seq', async (env) => {
    const r = await rig(env)
    await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    const seen: CoreEvent[] = []
    r.bus.subscribe(0, (e) => {
      seen.push(e)
    })
    await until(() => seen.length === 1)
    const streamId = newUlid(1)
    await r.bus.publish({ type: 'term.data', streamId, data: 'a' })
    await r.bus.publish({ type: 'term.data', streamId, data: 'b' })
    await r.bus.publish({ type: 'term.end', streamId })
    const after = await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => seen.length === 5)
    expect(seen.map((e) => e.type)).toEqual(['message.deleted', 'term.data', 'term.data', 'term.end', 'message.deleted'])
    expect(after.seq).toBe(2)
    expect(seen[1]?.seq).toBe(1)
    expect((await r.store.events.after(0, 100)).map((e) => e.type)).toEqual(['message.deleted', 'message.deleted'])
    const late: CoreEvent[] = []
    r.bus.subscribe(0, (e) => {
      late.push(e)
    })
    await until(() => late.length === 2)
    expect(late.map((e) => e.type)).toEqual(['message.deleted', 'message.deleted'])
  })

  eachStore('a terminal event published before a stored one reaches a slow reader before it', async (env) => {
    const r = await rig(env)
    await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    const { events } = r.store
    const floor = events.floor.bind(events)
    let delayed = false
    events.floor = async () => {
      if (!delayed) {
        delayed = true
        await Bun.sleep(150)
      }
      return floor()
    }
    const seen: CoreEvent[] = []
    r.bus.subscribe(0, (e) => {
      seen.push(e)
    })
    await r.bus.publish({ type: 'term.data', streamId: newUlid(1), data: 'a' })
    await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => seen.length === 3)
    expect(seen.map((e) => e.type)).toEqual(['message.deleted', 'term.data', 'message.deleted'])
  })

  eachStore('terminal events pile up per subscriber only to a cap, so a hanging one never delays another', async (env) => {
    const r = await rig(env)
    const fast: CoreEvent[] = []
    r.bus.subscribe(0, (e) => {
      fast.push(e)
    })
    r.bus.subscribe(0, () => new Promise<void>(() => undefined))
    const streamId = newUlid(1)
    for (let i = 0; i < 700; i++) await r.bus.publish({ type: 'term.data', streamId, data: String(i) })
    await until(() => (fast.at(-1) as { data?: string } | undefined)?.data === '699')
    expect(fast.length).toBeLessThanOrEqual(700)
  })

  eachStore('a subscriber that overflowed its terminal queue is told the stream ended so it can resync', async (env) => {
    const r = await rig(env)
    const seen: CoreEvent[] = []
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    r.bus.subscribe(0, async (e) => {
      seen.push(e)
      await gate
    })
    const streamId = newUlid(1)
    for (let i = 0; i < 700; i++) await r.bus.publish({ type: 'term.data', streamId, data: String(i) })
    release()
    await until(() => seen.some((e) => e.type === 'term.end'))
    const ended = seen.find((e) => e.type === 'term.end')
    expect(ended).toMatchObject({ type: 'term.end', streamId })
    const data = seen.filter((e) => e.type === 'term.data').map((e) => Number((e as { data: string }).data))
    expect(data.length).toBeLessThan(700)
    const gap = data.findIndex((n, i) => i > 0 && n !== (data[i - 1] ?? 0) + 1)
    if (gap !== -1)
      expect(seen.findIndex((e) => e.type === 'term.end')).toBeGreaterThan(
        seen.findIndex((e) => e.type === 'term.data' && Number((e as { data: string }).data) === data[gap - 1]),
      )
  })
})

describe('failed deliveries', () => {
  eachStore('a failed read of the event log is retried after a short delay without waiting for the next publish', async (env) => {
    const store = await env.open()
    const timers: { fn: () => void; ms: number }[] = []
    const clock = {
      ...env.clock,
      setTimeout: (fn: () => void, ms: number) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimeout: noop,
    }
    const logged: unknown[] = []
    const bus = await createEventBus({ store, clock, log: () => (e) => logged.push(e) })
    await bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    const real = store.events.after.bind(store.events)
    let failures = 1
    store.events = {
      ...store.events,
      after: (cursor, limit) => {
        if (failures-- > 0) return Promise.reject(new Error('db down'))
        return real(cursor, limit)
      },
    }
    const seen: CoreEvent[] = []
    bus.subscribe(0, (e) => {
      seen.push(e)
    })
    await until(() => logged.length === 1)
    expect(seen).toEqual([])
    await until(() => timers.length === 1)
    expect(timers[0]?.ms).toBeGreaterThan(0)
    timers[0]?.fn()
    await until(() => seen.length === 1)
    expect(seen[0]?.type).toBe('message.deleted')
  })
})
