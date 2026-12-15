import { describe, expect } from 'bun:test'
import type { IntentResult } from '@scherff/sdk'
import { createAdapterHost, newUlid } from '../../src/index'
import type { AdapterBackend, AdapterHost } from '../../src/index'
import { FakeAdapter } from '../support/fake-adapter'
import { rejection, rig, until } from '../support/helpers'
import type { Rig } from '../support/helpers'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const backend: AdapterBackend = {
  send: () => Promise.resolve<IntentResult>({ ok: true }),
  dashboard: () => Promise.reject(new Error('not used')),
  pastSessions: () => Promise.resolve([]),
  term: {
    open: () => Promise.reject(new Error('not used')),
    input: () => Promise.resolve<IntentResult>({ ok: true }),
    close: () => Promise.resolve(),
  },
}

function host(env: StoreEnv, r: Rig, timeoutMs = 50): AdapterHost {
  return createAdapterHost({
    store: r.store,
    bus: r.bus,
    clock: env.clock,
    locale: 'en',
    messageRetentionDays: 60,
    backend,
    home: env.home,
    log: () => (e) => r.logged.push(e),
    timeoutMs,
  })
}

describe('adapter host', () => {
  eachStore('isolated adapters: one that throws, hangs or fails to start never delays another', async (env) => {
    const r = await rig(env)
    const h = host(env, r)
    const bad = new FakeAdapter('bad', { failStart: true, failEvents: true })
    const slow = new FakeAdapter('slow', { hangStart: true, hangEvents: true })
    const stuck = new FakeAdapter('stuck', { hangEvents: true })
    const good = new FakeAdapter('good')
    await h.start([bad, slow, stuck, good])
    for (let i = 0; i < 3; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => good.events.length === 3)
    expect(good.events.map((e) => e.seq)).toEqual([1, 2, 3])
    expect(bad.events).toHaveLength(0)
    expect(stuck.events).toHaveLength(1)
    expect(r.logged.length).toBeGreaterThanOrEqual(2)
    await h.stop()
    expect(good.stopped).toBe(true)
    await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(good.events).toHaveLength(3)
  })

  eachStore('a hanging stop does not keep the host from stopping the others', async (env) => {
    const r = await rig(env)
    const h = host(env, r)
    const hang = new FakeAdapter('hang', { hangStop: true })
    const other = new FakeAdapter('other')
    await h.start([hang, other])
    await h.stop()
    expect(other.stopped).toBe(true)
  })

  eachStore('catch up after restart: no gap and no duplicate', async (env) => {
    const r = await rig(env)
    const h = host(env, r)
    const first = new FakeAdapter('web')
    await h.start([first])
    for (let i = 0; i < 3; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => first.events.length === 3)
    await h.stop()
    for (let i = 0; i < 2; i++) await r.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await r.store.close()
    const again = await rig(env)
    const h2 = host(env, again)
    const second = new FakeAdapter('web', { since: 3 })
    await h2.start([second])
    await again.bus.publish({ type: 'message.deleted', id: newUlid(1), conversationId: newUlid(1) })
    await until(() => second.events.length === 3)
    expect(second.events.map((e) => e.seq)).toEqual([4, 5, 6])
    await h2.stop()
  })

  eachStore('the context reads records and keeps refs per adapter', async (env) => {
    const r = await rig(env)
    const h = host(env, r)
    const a = new FakeAdapter('a')
    const b = new FakeAdapter('b')
    await h.start([a, b])
    const c = await r.records.openConversation({ kind: 'control', title: 'c' })
    const m = await r.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'x' }] })
    const ctx = a.ctx
    if (ctx === undefined) throw new Error('not started')
    expect(ctx.locale).toBe('en')
    expect((await ctx.conversations()).map((x) => x.id)).toEqual([c.id])
    expect((await ctx.messages(c.id)).map((x) => x.id)).toEqual([m.id])
    expect(await ctx.send({ type: 'readMark', conversationId: c.id, messageId: m.id })).toEqual({ ok: true })
    await ctx.refs.put('message', m.id, 'ext')
    expect(await ctx.refs.core('message', 'ext')).toBe(m.id)
    expect(await b.ctx?.refs.core('message', 'ext')).toBeUndefined()
    const file = await r.store.files.put(new Uint8Array([7]), 'n', 'text/plain')
    expect((await ctx.files.read(file.fileId))?.bytes).toEqual(new Uint8Array([7]))
    ctx.log({ level: 'info', message: 'hello' })
    expect(r.logged).toContainEqual({ level: 'info', message: 'hello' })
    await h.stop()
  })

  eachStore('two adapters with the same id are refused before anything starts', async (env) => {
    const r = await rig(env)
    const h = host(env, r)
    const one = new FakeAdapter('same')
    const error = await rejection(h.start([one, new FakeAdapter('same')]))
    expect(error.message).toContain('same')
    expect(one.ctx).toBeUndefined()
  })
})
