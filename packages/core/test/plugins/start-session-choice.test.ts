import { describe, expect } from 'bun:test'
import type { CommandHandlers } from '@scherff/protocol'
import type { PluginSessionRequest } from '@scherff/sdk'
import { ACCOUNTS_WITH_API } from '../control/connections-support'
import { live } from '../control/support'
import { FakePlugin } from '../support/fake-plugin'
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

function starting(r: HostRig): CommandHandlers {
  return {
    launch: () => {
      setTimeout(() => {
        r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('n1', { cwd: '/w/new' }) } })
      }, 10)
      return { tag: 'n1' }
    },
  }
}

async function plugin(r: HostRig): Promise<FakePlugin> {
  const p = new FakePlugin('alpha')
  await r.host.start([], [p])
  return p
}

describe('startSession with a chosen account and model', () => {
  eachStore('passes the provider, account and model on without changing the account the owner used last', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true, handlers: starting(r) })
    await r.store.settings.set('lastAccount.mac', 'default')
    const p = await plugin(r)
    expect(await p.handle.startSession(request({ provider: 'claude', accountId: 'ab12cd34', model: 'opus' }))).toMatchObject({ ok: true })
    expect(r.commands('mac', 'launch')[0]?.args).toEqual({ cwd: '/w/new', provider: 'claude', name: 'topic', accountId: 'ab12cd34', model: 'opus' })
    expect(await r.store.settings.get('lastAccount.mac')).toBe('default')
    await r.host.stop()
  })

  eachStore('a connection still only takes a model it lists', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true, handlers: starting(r) })
    const p = await plugin(r)
    expect(await p.handle.startSession(request({ accountId: 'api1', model: 'nope' }))).toEqual({ ok: false, code: 'action_stale' })
    expect(r.commands('mac', 'launch')).toEqual([])
    expect(await p.handle.startSession(request({ accountId: 'api1', model: 'm1' }))).toMatchObject({ ok: true })
    expect(r.commands('mac', 'launch')[0]?.args).toMatchObject({ accountId: 'api1', model: 'm1' })
    await r.host.stop()
  })

  eachStore('refuses an unknown account, an unknown provider and a malformed model without launching', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true, handlers: starting(r) })
    const p = await plugin(r)
    expect(await p.handle.startSession(request({ accountId: 'zz', model: 'opus' }))).toEqual({ ok: false, code: 'action_stale' })
    expect(await p.handle.startSession(request({ provider: 'nobody' }))).toMatchObject({ ok: false, code: 'provider_unknown' })
    expect(await p.handle.startSession(request({ model: '--resume' }))).toEqual({ ok: false, code: 'invalid_command', params: { field: 'model' } })
    expect(r.commands('mac', 'launch')).toEqual([])
    await r.host.stop()
  })

  eachStore('refuses a model the machine would silently ignore', async (env) => {
    const r = await hostRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, handlers: starting(r) })
    const p = await plugin(r)
    expect(await p.handle.startSession(request({ model: 'opus' }))).toMatchObject({ ok: false, code: 'not_supported' })
    expect(r.commands('mac', 'launch')).toEqual([])
    await r.host.stop()
  })
})
