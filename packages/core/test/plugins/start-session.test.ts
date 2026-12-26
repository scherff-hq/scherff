import { describe, expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { CommandHandlers } from '@scherff/protocol'
import type { FileRef, PluginSessionRequest, Ulid } from '@scherff/sdk'
import { live } from '../control/support'
import { FakePlugin } from '../support/fake-plugin'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { createStarter } from '../../src/index'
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

function launching(r: HostRig, after: () => void, tag = 'n1'): CommandHandlers {
  return {
    launch: () => {
      after()
      setTimeout(() => {
        r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live(tag, { cwd: '/w/new' }) } })
      }, 10)
      return { tag }
    },
  }
}

async function plugin(r: HostRig): Promise<FakePlugin> {
  const p = new FakePlugin('alpha')
  await r.host.start([], [p])
  return p
}

async function stored(r: HostRig, name: string, bytes: number[]): Promise<FileRef> {
  return r.store.files.put(new Uint8Array(bytes), name, name.endsWith('.png') ? 'image/png' : 'text/plain')
}

describe('startSession', () => {
  eachStore('starts a session on the named machine and folder, saves the files and delivers the prompt as the first message', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { handlers: launching(r, () => undefined) })
    const p = await plugin(r)
    const one = await stored(r, 'a.png', [1, 2])
    const two = await stored(r, 'b.txt', [3])
    const result = await p.handle.startSession(request({ files: [one, two] }))
    if (!result.ok) throw new Error(`refused ${result.code}`)
    expect(r.commands('mac', 'launch')).toEqual([{ name: 'launch', args: { cwd: '/w/new', provider: 'claude', name: 'topic' } }])
    expect(result.conversationId).toBe(r.conversation('n1@mac'))
    expect(r.commands('mac', 'filePut').filter((c) => c.args.done === true)).toHaveLength(2)
    const inbound = r.commands('mac', 'inbound')
    expect(inbound).toHaveLength(1)
    expect(inbound[0]?.args).toEqual({ tag: 'n1', text: 'carry on\nSent an image: /inbox/saved-file.png\nSent a file: /inbox/saved-file.png' })
    const messages = await r.store.messages.page(result.conversationId, { limit: 20 })
    expect(messages.filter((m) => m.author.kind === 'user')).toHaveLength(1)
    expect(messages[0]).toMatchObject({ origin: 'plugin:alpha', blocks: [{ type: 'markdown', text: 'carry on' }, { type: 'file' }, { type: 'file' }] })
    await r.host.stop()
  })

  eachStore('createStarter passes provider, account, remember false and origin', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { handlers: launching(r, () => undefined) })
    await r.store.settings.set('lastAccount.mac', 'default')
    const start = createStarter({
      store: r.store,
      records: r.records,
      directory: r.directory,
      bus: r.bus,
      clock: env.clock,
      input: r.input.deps,
      launch: r.control.launch.begin,
      timeoutMs: 150,
    })
    const result = await start({ ...request(), origin: 'alarm:A1', provider: 'claude', accountId: 'ab12cd34', remember: false })
    if (!result.ok) throw new Error(`refused ${result.code}`)
    expect(r.commands('mac', 'launch')[0]?.args).toEqual({ cwd: '/w/new', provider: 'claude', name: 'topic', accountId: 'ab12cd34' })
    expect(await r.store.settings.get('lastAccount.mac')).toBe('default')
    const messages = await r.store.messages.page(result.conversationId, { limit: 20 })
    expect(messages[0]).toMatchObject({ origin: 'alarm:A1' })
    await r.host.stop()
  })

  eachStore('the starter reports a session that never appeared as session_not_started while a plugin still sees not_ready', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { handlers: { launch: () => ({ tag: 'n1' }) } })
    const start = createStarter({
      store: r.store,
      records: r.records,
      directory: r.directory,
      bus: r.bus,
      clock: env.clock,
      input: r.input.deps,
      launch: r.control.launch.begin,
      timeoutMs: 50,
    })
    expect(await start({ ...request(), origin: 'alarm:A1' })).toEqual({ ok: false, code: 'session_not_started' })
    expect(r.commands('mac', 'inbound')).toEqual([])
    await r.host.stop()
  })

  eachStore('a launch the agent refuses by name answers at once with that reason', async (env) => {
    const r = await hostRig(env, 50, 60_000)
    await r.up('mac', {
      handlers: {
        launch: () => {
          throw new AgentCommandError({ code: 'cwd_missing', params: { cwd: '/w/new' } })
        },
      },
    })
    const p = await plugin(r)
    expect(await p.handle.startSession(request())).toEqual({ ok: false, code: 'cwd_missing', params: { cwd: '/w/new' } })
    await r.host.stop()
  })

  eachStore('a launch that fails without a named reason still takes the session that comes up', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', {
      handlers: {
        launch: (args) => {
          void launching(r, () => undefined).launch?.(args)
          throw new Error('the dialog check failed')
        },
      },
    })
    const p = await plugin(r)
    expect(await p.handle.startSession(request())).toMatchObject({ ok: true })
    await r.host.stop()
  })

  eachStore('an offline machine and an unknown machine are refused without launching', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { handlers: launching(r, () => undefined) })
    const p = await plugin(r)
    expect(await p.handle.startSession(request({ machineId: 'srv' }))).toEqual({ ok: false, code: 'offline' })
    expect(await p.handle.startSession(request({ machineId: 'nowhere' }))).toEqual({ ok: false, code: 'no_machine' })
    expect(r.commands('mac', 'launch')).toEqual([])
    await r.host.stop()
  })

  eachStore('a session that does not start in time gives one refusal and a late session gets no prompt', async (env) => {
    const r = await hostRig(env, 50, 60)
    let late: (() => void) | undefined
    await r.up('mac', {
      handlers: {
        launch: () => {
          late = () => r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('n1', { cwd: '/w/new' }) } })
          return { tag: 'n1' }
        },
      },
    })
    const p = await plugin(r)
    expect(await p.handle.startSession(request())).toEqual({ ok: false, code: 'not_ready' })
    late?.()
    await until(() => r.directory.get('n1@mac')?.conversationId !== undefined)
    await r.control.settled()
    expect(r.commands('mac', 'inbound')).toEqual([])
    expect(r.commands('mac', 'filePut')).toEqual([])
    await r.host.stop()
  })

  eachStore('only a new session in the requested folder counts, not one that was already there', async (env) => {
    const r = await hostRig(env, 50, 60)
    await r.up('mac', {
      sessions: [live('old', { cwd: '/w/new' })],
      handlers: {
        launch: () => {
          setTimeout(() => {
            r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('elsewhere', { cwd: '/w/other' }) } })
          }, 10)
          return { tag: 'elsewhere' }
        },
      },
    })
    const p = await plugin(r)
    expect(await p.handle.startSession(request())).toEqual({ ok: false, code: 'not_ready' })
    expect(r.commands('mac', 'inbound')).toEqual([])
    await r.host.stop()
  })

  eachStore('a file that is no longer stored refuses the request before anything launches', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { handlers: launching(r, () => undefined) })
    const p = await plugin(r)
    const missing: Ulid = '01J00000000000000000000999'
    expect(await p.handle.startSession(request({ files: [{ fileId: missing, name: 'x.txt', size: 1, mime: 'text/plain' }] }))).toEqual({
      ok: false,
      code: 'invalid_command',
      params: { field: 'files' },
    })
    expect(r.commands('mac', 'launch')).toEqual([])
    await r.host.stop()
  })

  eachStore('an invalid request is refused without launching', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { handlers: launching(r, () => undefined) })
    const p = await plugin(r)
    expect(await p.handle.startSession(request({ cwd: '' }))).toEqual({ ok: false, code: 'invalid_command', params: { field: 'cwd' } })
    expect(await p.handle.startSession(request({ prompt: '' }))).toEqual({ ok: false, code: 'invalid_command', params: { field: 'prompt' } })
    expect(r.commands('mac', 'launch')).toEqual([])
    await r.host.stop()
  })
})
