import { expect } from 'bun:test'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import type { IntentResult } from '@scherff/sdk'
import { createAdapterHost } from '../../src/index'
import type { AdapterBackend } from '../../src/index'
import { FakeAdapter } from '../support/fake-adapter'
import { rejection, rig } from '../support/helpers'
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

async function started(env: StoreEnv, r: Rig, id = 'web') {
  const host = createAdapterHost({
    store: r.store,
    bus: r.bus,
    clock: env.clock,
    locale: 'en',
    messageRetentionDays: 60,
    backend,
    home: env.home,
    log: () => (e) => r.logged.push(e),
  })
  const adapter = new FakeAdapter(id)
  await host.start([adapter])
  const ctx = adapter.ctx
  if (ctx === undefined) throw new Error('not started')
  return { host, ctx }
}

eachStore('the context kv is the adapter own namespace', async (env) => {
  const r = await rig(env)
  const web = await started(env, r, 'web')
  await web.ctx.kv.put('a', { n: 1 })
  expect(await r.store.kv('web').get('a')).toEqual({ n: 1 })
  expect(await r.store.kv('other').get('a')).toBeUndefined()
  await web.host.stop()
})

eachStore('dataDir is created inside the hub home with mode 0700 and is per adapter', async (env) => {
  const r = await rig(env)
  const one = await started(env, r, 'web')
  expect(one.ctx.dataDir).toBe(join(env.home, 'adapters', 'web'))
  expect(statSync(one.ctx.dataDir).isDirectory()).toBe(true)
  expect(statSync(one.ctx.dataDir).mode & 0o777).toBe(0o700)
  await one.host.stop()
})

eachStore('an adapter id that could leave its folder is refused', async (env) => {
  const r = await rig(env)
  const host = createAdapterHost({
    store: r.store,
    bus: r.bus,
    clock: env.clock,
    locale: 'en',
    messageRetentionDays: 60,
    backend,
    home: env.home,
    log: () => (e) => r.logged.push(e),
  })
  expect((await rejection(host.start([new FakeAdapter('../evil')]))).message).toContain('adapter id')
})

eachStore('read state counts only session and system messages after the read mark and ignores deleted ones', async (env) => {
  const r = await rig(env)
  const { ctx, host } = await started(env, r)
  const c = await r.records.openConversation({ kind: 'control', title: 'c' })
  const empty = await r.records.openConversation({ kind: 'control', title: 'empty' })
  const text = (id: string, kind: 'user' | 'session' | 'system') =>
    r.records.createMessage({ conversationId: id, author: { kind }, blocks: [{ type: 'markdown', text: kind }] })
  const first = await text(c.id, 'session')
  await text(c.id, 'user')
  const second = await text(c.id, 'system')
  const gone = await text(c.id, 'session')
  await r.records.deleteMessage(gone.id)
  const byId = async () => new Map((await ctx.readState()).map((e) => [e.conversationId, e]))
  expect((await byId()).get(c.id)).toEqual({ conversationId: c.id, unread: 2 })
  expect((await byId()).get(empty.id)).toEqual({ conversationId: empty.id, unread: 0 })
  await r.store.settings.setReadUpTo(c.id, first.id)
  expect((await byId()).get(c.id)).toEqual({ conversationId: c.id, readUpTo: first.id, unread: 1 })
  await r.store.settings.setReadUpTo(c.id, second.id)
  expect((await byId()).get(c.id)).toEqual({ conversationId: c.id, readUpTo: second.id, unread: 0 })
  await host.stop()
})

eachStore('lastSeq is the sequence of the newest stored event', async (env) => {
  const r = await rig(env)
  const { ctx, host } = await started(env, r)
  const before = await ctx.lastSeq()
  const c = await r.records.openConversation({ kind: 'control', title: 'c' })
  await r.records.createMessage({ conversationId: c.id, author: { kind: 'session' }, blocks: [{ type: 'markdown', text: 'x' }] })
  expect(await ctx.lastSeq()).toBe(before + 2)
  await host.stop()
})

eachStore('the context send tells the backend which adapter is calling', async (env) => {
  const r = await rig(env)
  const calls: string[] = []
  const spy: AdapterBackend = { ...backend, send: (_intent, adapterId) => (calls.push(adapterId), Promise.resolve<IntentResult>({ ok: true })) }
  const host = createAdapterHost({
    store: r.store,
    bus: r.bus,
    clock: env.clock,
    locale: 'en',
    messageRetentionDays: 60,
    backend: spy,
    home: env.home,
    log: () => (e) => r.logged.push(e),
  })
  const adapter = new FakeAdapter('telegram')
  await host.start([adapter])
  await adapter.ctx?.send({ type: 'readMark', conversationId: 'x', messageId: 'y' })
  expect(calls).toEqual(['telegram'])
  await host.stop()
})

eachStore('the context tells an adapter how many days core keeps messages', async (env) => {
  const r = await rig(env)
  const { ctx, host } = await started(env, r)
  expect(ctx.messageRetentionDays).toBe(60)
  await host.stop()
})
