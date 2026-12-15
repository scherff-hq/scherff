import { describe, expect } from 'bun:test'
import type { CoreEvent } from '@scherff/sdk'
import { until, rejection } from '../support/helpers'
import { FakePlugin } from '../support/fake-plugin'
import { FakeAdapter } from '../support/fake-adapter'
import { eachStore } from '../support/stores'
import { hostRig } from './support'

const text = (value: string) => [{ type: 'markdown' as const, text: value }]

describe('plugin host', () => {
  eachStore('open, post, edit, close and reopen emit events in order and survive a restart', async (env) => {
    const r = await hostRig(env)
    const plugin = new FakePlugin('sample')
    await r.host.start([], [plugin])
    const opened = await plugin.handle.conversations.open({ title: 'Topic' })
    const posted = await plugin.handle.post(opened.id, { blocks: text('one'), notify: true })
    if (!posted.ok) throw new Error('post refused')
    await plugin.handle.edit(posted.messageId, { blocks: text('two') })
    await plugin.handle.conversations.close(opened.id)
    await plugin.handle.conversations.reopen(opened.id)
    const types = (await r.store.events.after(0, 1000)).map((e: CoreEvent) => e.type).filter((t) => t.startsWith('conversation.') || t.startsWith('message.'))
    expect(types).toEqual(['conversation.opened', 'message.created', 'message.updated', 'conversation.closed', 'conversation.reopened'])
    await r.host.stop()
    await r.store.close()
    const again = await env.open()
    expect((await again.conversations.get(opened.id))?.status).toBe('open')
    expect((await again.messages.get(posted.messageId))?.blocks).toEqual(text('two'))
    expect((await again.messages.get(posted.messageId))?.author).toEqual({ kind: 'plugin', plugin: 'sample' })
  })

  eachStore('a stored plugin button reaches its handler with the payload and an old button still works after a restart', async (env) => {
    const r = await hostRig(env)
    const plugin = new FakePlugin('sample')
    await r.host.start([], [plugin])
    const seen: unknown[] = []
    plugin.handle.actions({
      close: (payload) => {
        seen.push(payload)
        return { ok: true }
      },
    })
    const opened = await plugin.handle.conversations.open({ title: 'Topic' })
    const posted = await plugin.handle.post(opened.id, {
      blocks: text('b'),
      buttons: [[{ action: { type: 'plugin.action', plugin: 'sample', kind: 'close', payload: { topic: 'x' } }, label: { text: 'Close' } }]],
      notify: false,
    })
    if (!posted.ok) throw new Error('post refused')
    const stored = (await r.store.messages.get(posted.messageId))?.actions[0]?.[0]
    if (stored === undefined) throw new Error('button not stored')
    expect(await r.intent({ type: 'invokeAction', actionId: stored.id })).toEqual({ ok: true })
    expect(seen).toEqual([{ topic: 'x' }])
    await r.host.stop()
    expect(await r.intent({ type: 'invokeAction', actionId: stored.id })).toEqual({ ok: false, code: 'not_supported' })
  })

  eachStore('an unknown plugin or kind is not supported and a throwing handler is logged and answered with the generic failure', async (env) => {
    const r = await hostRig(env)
    const plugin = new FakePlugin('sample')
    await r.host.start([], [plugin])
    plugin.handle.actions({
      boom: () => {
        throw new Error('handler failed')
      },
      ok: () => ({ ok: true }),
    })
    expect(await r.perform('sample', 'missing')).toEqual({ ok: false, code: 'not_supported' })
    expect(await r.perform('other', 'ok')).toEqual({ ok: false, code: 'not_supported' })
    expect(await r.perform('sample', 'boom')).toEqual({ ok: false, code: 'internal' })
    expect(r.scoped.filter((l) => l.scope === 'plugin:sample')).toHaveLength(1)
    expect(await r.perform('sample', 'ok')).toEqual({ ok: true })
    await r.host.stop()
  })

  eachStore('an id used by an adapter and a plugin, or an invalid plugin id, is refused at start', async (env) => {
    const r = await hostRig(env)
    expect((await rejection(r.host.start([new FakeAdapter('same')], [new FakePlugin('same')]))).message).toContain('duplicate')
    expect((await rejection(r.host.start([], [new FakePlugin('Bad_Id')]))).message).toContain('Bad_Id')
    expect((await rejection(r.host.start([], [new FakePlugin('twice'), new FakePlugin('twice')]))).message).toContain('duplicate')
  })

  eachStore('a plugin whose start throws or hangs leaves the hub and the adapters running', async (env) => {
    const r = await hostRig(env)
    const adapter = new FakeAdapter('good')
    const failing = new FakePlugin('failing', { failStart: true })
    const hanging = new FakePlugin('hanging', { hangStart: true })
    const fine = new FakePlugin('fine')
    await r.host.start([adapter], [failing, hanging, fine])
    expect(r.scoped.some((l) => l.scope === 'adapters')).toBe(true)
    const opened = await fine.handle.conversations.open({ title: 'Still works' })
    await until(() => adapter.events.some((e) => e.type === 'conversation.opened'))
    expect(opened.plugin).toBe('fine')
    await r.host.stop()
    expect(fine.stopped).toBe(true)
  })

  eachStore(
    'an agent plugin frame reaches onAgent with the authenticated machine, an unknown kind is ignored and logged, and sendAgent reaches the agent',
    async (env) => {
      const r = await hostRig(env)
      const plugin = new FakePlugin('sample')
      await r.host.start([], [plugin])
      await r.up('mac')
      const got: [string, unknown][] = []
      plugin.handle.onAgent('hello', (machineId, payload) => {
        got.push([machineId, payload])
      })
      const agent = r.agents.mac
      if (agent === undefined) throw new Error('no agent')
      agent.send({ type: 'plugin', plugin: 'sample', kind: 'hello', payload: { a: 1 } })
      agent.send({ type: 'plugin', plugin: 'sample', kind: 'nope', payload: {} })
      agent.send({ type: 'plugin', plugin: 'other', kind: 'hello', payload: {} })
      await until(() => got.length === 1 && r.scoped.some((l) => l.scope === 'plugin:sample'))
      expect(got).toEqual([['mac', { a: 1 }]])
      expect(plugin.handle.sendAgent('mac', 'down', { b: 2 })).toBe(true)
      await until(() => agent.received.some((m) => (m as { type: string }).type === 'plugin'))
      expect(agent.received.filter((m) => (m as { type: string }).type === 'plugin')).toEqual([
        { type: 'plugin', plugin: 'sample', kind: 'down', payload: { b: 2 } },
      ])
      expect(plugin.handle.sendAgent('srv', 'down', {})).toBe(false)
      await r.host.stop()
      agent.send({ type: 'plugin', plugin: 'sample', kind: 'hello', payload: { a: 2 } })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(got).toHaveLength(1)
    },
  )

  eachStore('dashboard buttons appear in the state, a change emits dashboard.updated and an unchanged set emits nothing', async (env) => {
    const r = await hostRig(env)
    const plugin = new FakePlugin('sample')
    await r.host.start([], [plugin])
    const button = { id: 'open', label: { text: 'Open' }, action: { type: 'plugin.action' as const, plugin: 'sample', kind: 'open' } }
    plugin.handle.dashboardButtons([button])
    await r.control.settled()
    expect((await r.backend.dashboard()).plugins).toEqual([{ plugin: 'sample', ...button }])
    const count = async () => (await r.dashboards()).length
    const before = await count()
    expect(before).toBeGreaterThan(0)
    plugin.handle.dashboardButtons([button])
    await r.control.settled()
    expect(await count()).toBe(before)
    plugin.handle.dashboardButtons([{ ...button, label: { text: 'Other' } }])
    await r.control.settled()
    expect(await count()).toBe(before + 1)
    await r.host.stop()
    await r.control.settled()
    expect((await r.backend.dashboard()).plugins).toEqual([])
  })
})
