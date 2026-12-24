import { describe, expect } from 'bun:test'
import type { PluginSessionRequest, PluginSessionStarted } from '@scherff/sdk'
import { live } from '../control/support'
import { FakePlugin } from '../support/fake-plugin'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { hostRig } from './support'
import type { HostRig } from './support'

const request = (over: Partial<PluginSessionRequest> = {}): PluginSessionRequest => ({
  machineId: 'mac',
  cwd: '/w/new',
  name: 'topic',
  prompt: 'carry on',
  files: [],
  ...over,
})

function connects(r: HostRig, tag: string, cwd = '/w/new'): void {
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live(tag, { cwd }) } })
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function plugin(r: HostRig, id = 'alpha'): Promise<FakePlugin> {
  const p = new FakePlugin(id)
  await r.host.start([], [p])
  return p
}

async function sessionsOpened(r: HostRig): Promise<number> {
  return (await r.store.conversations.list()).filter((c) => c.kind === 'session').length
}

describe('startSession inside a plugin conversation', () => {
  eachStore('the conversation becomes the session and keeps its title and messages', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', {
      handlers: {
        launch: () => {
          setTimeout(() => {
            connects(r, 'n1')
          }, 10)
          return { tag: 'n1' }
        },
      },
    })
    const p = await plugin(r)
    const asked: string[] = []
    p.handle.hooks({ onUserMessage: (_, text) => void asked.push(text) })
    const own = await p.handle.conversations.open({ title: 'Research' })
    const posted = await p.handle.post(own.id, { blocks: [{ type: 'markdown', text: 'On it' }], notify: false })
    if (!posted.ok) throw new Error(posted.code)
    expect(await p.handle.startSession(request({ conversationId: own.id }))).toEqual({ ok: true, conversationId: own.id })
    expect(await r.store.conversations.get(own.id)).toMatchObject({ kind: 'session', title: 'Research', machineId: 'mac', cwd: '/w/new', provider: 'claude' })
    expect(await sessionsOpened(r)).toBe(1)
    expect((await r.store.messages.page(own.id, { limit: 20 })).map((m) => m.author.kind).sort()).toEqual(['plugin', 'user'])
    expect((await r.intent({ type: 'userMessage', conversationId: own.id, text: 'and then?' })).ok).toBe(true)
    expect(r.commands('mac', 'inbound').map((c) => c.args)).toEqual([{ tag: 'n1', text: 'carry on' }])
    expect((await r.store.messages.page(own.id, { limit: 20 })).filter((m) => m.delivery === 'stored')).toHaveLength(1)
    expect(asked).toEqual([])
    expect(await p.handle.edit(posted.messageId, { blocks: [{ type: 'markdown', text: 'Done' }] })).toEqual({ ok: true })
    expect(await p.handle.post(own.id, { blocks: [{ type: 'markdown', text: 'x' }], notify: false })).toEqual({ ok: false, code: 'not_supported' })
    await r.host.stop()
  })

  eachStore('a session that connects before the launch answers is adopted too, and only the launched one', async (env) => {
    const r = await hostRig(env, 50, 1000)
    await r.up('mac', {
      handlers: {
        launch: async () => {
          connects(r, 'stranger')
          connects(r, 'n1')
          await pause(40)
          return { tag: 'n1' }
        },
      },
    })
    const p = await plugin(r)
    const own = await p.handle.conversations.open({ title: 'Research' })
    expect(await p.handle.startSession(request({ conversationId: own.id }))).toEqual({ ok: true, conversationId: own.id })
    await until(() => r.directory.get('stranger@mac')?.conversationId !== undefined)
    expect(r.directory.get('n1@mac')?.conversationId).toBe(own.id)
    expect(r.directory.get('stranger@mac')?.conversationId).not.toBe(own.id)
    expect(await sessionsOpened(r)).toBe(2)
    expect(r.commands('mac', 'inbound').map((c) => c.args.tag)).toEqual(['n1'])
    await r.host.stop()
  })

  eachStore('a session that never connects leaves the conversation with the plugin', async (env) => {
    const r = await hostRig(env, 50, 60)
    await r.up('mac', { handlers: { launch: () => ({ tag: 'n1' }) } })
    const p = await plugin(r)
    const own = await p.handle.conversations.open({ title: 'Research' })
    expect(await p.handle.startSession(request({ conversationId: own.id }))).toEqual({ ok: false, code: 'not_ready' })
    connects(r, 'n1')
    await until(() => r.directory.get('n1@mac')?.conversationId !== undefined)
    expect(r.directory.get('n1@mac')?.conversationId).not.toBe(own.id)
    expect((await r.store.conversations.get(own.id))?.kind).toBe('plugin')
    expect(r.commands('mac', 'inbound')).toEqual([])
    await r.host.stop()
  })

  eachStore('a failed launch answers at once and releases the conversation', async (env) => {
    const r = await hostRig(env, 50, 60_000)
    await r.up('mac', {
      handlers: {
        launch: () => {
          throw new Error('no tmux')
        },
      },
    })
    const p = await plugin(r)
    const own = await p.handle.conversations.open({ title: 'Research' })
    expect(await p.handle.startSession(request({ conversationId: own.id }))).toEqual({ ok: false, code: 'not_ready' })
    expect((await r.store.conversations.get(own.id))?.kind).toBe('plugin')
    connects(r, 'later')
    await until(() => r.directory.get('later@mac')?.conversationId !== undefined)
    expect(r.directory.get('later@mac')?.conversationId).not.toBe(own.id)
    await r.host.stop()
  })

  eachStore('only an open conversation of the plugin itself can be handed over', async (env) => {
    const r = await hostRig(env)
    await r.up('mac')
    const p = await plugin(r)
    const foreign = await r.records.openConversation({ kind: 'plugin', title: 'Foreign', plugin: 'other' })
    const closed = await p.handle.conversations.open({ title: 'Closed' })
    await p.handle.conversations.close(closed.id)
    const invalid: PluginSessionStarted = { ok: false, code: 'invalid_command', params: { field: 'conversationId' } }
    expect(await p.handle.startSession(request({ conversationId: foreign.id }))).toEqual({ ok: false, code: 'not_supported' })
    expect(await p.handle.startSession(request({ conversationId: closed.id }))).toEqual(invalid)
    expect(await p.handle.startSession(request({ conversationId: '01J00000000000000000000999' }))).toEqual(invalid)
    expect(r.commands('mac', 'launch')).toEqual([])
    await r.host.stop()
  })

  eachStore('asking twice for the same conversation launches one session', async (env) => {
    const r = await hostRig(env, 50, 200)
    let n = 0
    await r.up('mac', {
      handlers: {
        launch: () => {
          const tag = `n${String(++n)}`
          setTimeout(() => {
            connects(r, tag)
          }, 10)
          return { tag }
        },
      },
    })
    const p = await plugin(r)
    const own = await p.handle.conversations.open({ title: 'Research' })
    const twice = [request({ conversationId: own.id }), request({ conversationId: own.id }), request({ conversationId: own.id, cwd: '/w/else' })]
    const results = await Promise.all(twice.map((one) => p.handle.startSession(one)))
    expect(results.filter((one) => one.ok)).toHaveLength(1)
    expect(results.filter((one) => !one.ok && one.code === 'invalid_command')).toHaveLength(2)
    expect(r.commands('mac', 'launch')).toHaveLength(1)
    await r.host.stop()
  })

  eachStore('two starts in one folder at the same time each get their own session and prompt', async (env) => {
    const r = await hostRig(env, 50, 1000)
    let n = 0
    await r.up('mac', {
      handlers: {
        launch: () => {
          const tag = `n${String(++n)}`
          setTimeout(() => {
            connects(r, tag)
          }, 10)
          return { tag }
        },
      },
    })
    const p = await plugin(r)
    const own = await p.handle.conversations.open({ title: 'Research' })
    const [first, second] = await Promise.all([
      p.handle.startSession(request({ prompt: 'one', conversationId: own.id })),
      p.handle.startSession(request({ prompt: 'two' })),
    ])
    expect(first).toEqual({ ok: true, conversationId: own.id })
    expect(second.ok && second.conversationId !== own.id).toBe(true)
    const prompts = r.commands('mac', 'inbound').map((c) => c.args)
    expect(prompts.map((a) => a.tag).sort()).toEqual(['n1', 'n2'])
    const adopted = prompts.find((a) => r.directory.get(`${String(a.tag)}@mac`)?.conversationId === own.id)
    expect(adopted?.text).toBe('one')
    expect(prompts.find((a) => a !== adopted)?.text).toBe('two')
    await r.host.stop()
  })
})
