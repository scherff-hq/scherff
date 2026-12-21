import { describe, expect, test } from 'bun:test'
import { AgentCommandError, RpcError } from '@scherff/protocol'
import type { Account } from '@scherff/protocol'
import { connectionAddAction } from '../../src/control/connections'
import type { ControlDeps } from '../../src/control/common'
import { chosenAccount } from '../../src/control/common'
import { maskSecrets } from '../../src/util/log'
import { eachStore } from '../support/stores'
import { ACCOUNTS, controlRig, live } from './support'
import type { ControlRig } from './support'

const KEY = 'sk-ant-test-0000000000000000'
const add = { type: 'connection.add' as const, machineId: 'mac', kind: 'anthropic' as const, label: 'Work key', key: KEY }
const MODELS = [
  { id: 'm1', label: 'Model one' },
  { id: 'm2', label: 'Model two' },
]
const API: Account = { id: 'api1', isDefault: false, label: 'Work key', api: { kind: 'anthropic', models: MODELS } }
const ACCOUNTS_WITH_API: Account[] = [...ACCOUNTS, API]

const start = (over: Record<string, unknown> = {}) => ({ type: 'session.start' as const, machineId: 'mac', cwd: '/w/demo', ...over })

async function everythingStored(r: ControlRig): Promise<string> {
  const messages = await r.control_()
  const events = await r.store.events.after(0, 100_000)
  const conversations = await r.store.conversations.list()
  return JSON.stringify({ messages, events, conversations, logged: r.logged.map(String) })
}

describe('connection.add', () => {
  eachStore('relays to the machine and stores nothing', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { connections: true, handlers: { connectionAdd: () => ({ accountId: 'api1' }) } })
    expect(await r.act(add)).toEqual({ ok: true })
    await r.control.settled()
    expect(r.commands('mac', 'connectionAdd')).toEqual([{ name: 'connectionAdd', args: { kind: 'anthropic', label: 'Work key', key: KEY } }])
    expect(await everythingStored(r)).not.toContain(KEY)
    expect(JSON.stringify(await r.dashboards())).not.toContain(KEY)
  })

  eachStore('an agent without support is refused and gets no command', async (env) => {
    const r = await controlRig(env)
    await r.up('mac')
    expect(await r.act(add)).toEqual({ ok: false, code: 'connection_no_machine_support' })
    expect(r.commands('mac', 'connectionAdd')).toEqual([])
  })

  eachStore('a rejected key comes back as its own notice', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', {
      connections: true,
      handlers: {
        connectionAdd: () => {
          throw new AgentCommandError({ code: 'connection_key_rejected', detail: KEY })
        },
      },
    })
    expect(await r.act(add)).toEqual({ ok: false, code: 'connection_key_rejected' })
    expect(await everythingStored(r)).not.toContain(KEY)
  })

  eachStore('an internal failure that echoes the key leaves it out of logs and messages', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', {
      connections: true,
      handlers: {
        connectionAdd: () => {
          throw new Error(`fetch failed for header x-api-key: ${KEY}`)
        },
      },
    })
    expect(await r.act(add)).toEqual({ ok: false, code: 'internal' })
    await r.control.settled()
    expect(await everythingStored(r)).not.toContain(KEY)
    expect(JSON.stringify(await r.dashboards())).not.toContain(KEY)
  })

  const key = 'plain-key-without-prefix-123456'
  const direct = (command: () => Promise<never>) => {
    const logged: unknown[] = []
    const deps = {
      machines: () => Promise.resolve([{ id: 'mac', name: 'Mac' }]),
      links: { isOnline: () => true, supportsConnections: () => true, command },
      log: () => (e: unknown) => logged.push(e),
      refresh: () => undefined,
    } as unknown as ControlDeps
    return { run: () => connectionAddAction(deps)({ ...add, key }), logged }
  }

  test('a timeout and a closed transport are reported without the key', async () => {
    for (const error of [new RpcError('timeout', `connectionAdd: no result within 30000 ms for ${key}`), new RpcError('closed', `closed ${key}`)]) {
      const { run, logged } = direct(() => Promise.reject(error))
      expect(await run()).toEqual({ ok: false, code: 'not_ready' })
      expect(logged).toHaveLength(1)
      expect(JSON.stringify(logged.map((e) => (e instanceof Error ? e.message : e)))).not.toContain(key)
      expect(logged.map((e) => (e instanceof Error ? (e.stack ?? '') : '')).join()).not.toContain(key)
    }
  })

  test('the hub log masks an Anthropic key', () => {
    expect(maskSecrets(`x ${KEY} y`)).toBe('x sk-*** y')
  })
})

describe('starting with a model', () => {
  eachStore('an API account and a listed model are passed on and the account is not remembered', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true })
    expect(await r.act(start({ accountId: 'api1', model: 'm1' }))).toEqual({ ok: true })
    await r.control.settled()
    expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'api1', model: 'm1' })
    expect(await r.store.settings.get('lastAccount.mac')).toBeUndefined()
    await r.act(start())
    await r.control.settled()
    expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude' })
  })

  eachStore('an API account without a model starts on the account alone', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true })
    expect(await r.act(start({ accountId: 'api1' }))).toEqual({ ok: true })
    await r.control.settled()
    expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'api1' })
  })

  eachStore('a remembered API account from earlier is ignored', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true })
    await r.store.settings.set('lastAccount.mac', 'api1')
    await r.act(start())
    await r.control.settled()
    expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude' })
  })

  eachStore('a model the connection does not list or a subscription account is refused', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true })
    expect(await r.act(start({ accountId: 'api1', model: 'nope' }))).toEqual({ ok: false, code: 'action_stale' })
    expect(await r.act(start({ accountId: 'ab12cd34', model: 'm1' }))).toEqual({ ok: false, code: 'action_stale' })
    expect(await r.act(start({ model: 'm1' }))).toEqual({ ok: false, code: 'action_stale' })
    await r.control.settled()
    expect(r.commands('mac', 'launch')).toEqual([])
    expect(await r.store.settings.get('lastAccount.mac')).toBeUndefined()
  })

  eachStore('an agent without the connections flag never receives a model', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API })
    expect(await r.act(start({ accountId: 'api1', model: 'm1' }))).toEqual({ ok: true })
    await r.control.settled()
    expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'api1' })
  })

  eachStore('switching a session to an API account does not remember it', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', {
      accounts: ACCOUNTS_WITH_API,
      connections: true,
      sessions: [live('t1', { sessionId: 'cafe0001', account: 'default' })],
      handlers: {
        stop: () => {
          r.agents.mac?.send({
            type: 'sessionEvent',
            event: { kind: 'bridge', session: live('t1', { sessionId: 'cafe0001', connected: false, status: 'ended' }) },
          })
          return undefined
        },
      },
    })
    await r.store.settings.set('lastAccount.mac', 'ab12cd34')
    expect(await r.act({ type: 'session.switchAccount', conversationId: r.conversation('t1@mac'), accountId: 'api1' })).toEqual({ ok: true })
    await r.control.settled()
    expect(r.commands('mac', 'resume')[0]?.args).toMatchObject({ accountId: 'api1' })
    expect(await r.store.settings.get('lastAccount.mac')).toBe('ab12cd34')
  })
})

describe('automatic account choice', () => {
  eachStore('a logged out default never falls back to an API account', async (env) => {
    const r = await controlRig(env)
    const deps = { store: r.store }
    const out = { id: 'default', isDefault: true, provider: 'claude', loggedIn: false }
    const api = { id: 'api1', isDefault: false, provider: 'claude', label: 'Work key', api: { kind: 'anthropic', models: MODELS } }
    expect(await chosenAccount(deps, 'mac', [out, api], 'claude')).toBeUndefined()
    await r.store.settings.set('lastAccount.mac', 'api1')
    expect(await chosenAccount(deps, 'mac', [{ ...out, loggedIn: true }, api], 'claude')).toBeUndefined()
    expect(await chosenAccount(deps, 'mac', [api], 'claude')).toBeUndefined()
    const work = { id: 'w', isDefault: false, provider: 'claude', email: 'w@x' }
    expect(await chosenAccount(deps, 'mac', [out, api, work], 'claude')).toEqual(work)
  })
})

describe('dashboard', () => {
  eachStore('lists the models of an API account and flags a machine that supports connections', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { accounts: ACCOUNTS_WITH_API, connections: true })
    await r.control.dashboard.settled()
    const state = await r.control.dashboard.state()
    const machine = state.machines.find((m) => m.id === 'mac')
    expect(machine?.connections).toBe(true)
    const entry = machine?.accounts.claude?.find((a) => a.id === 'api1')
    expect(entry).toMatchObject({ label: 'Work key', api: { kind: 'anthropic', models: MODELS } })
    expect(machine?.accounts.claude?.find((a) => a.id === 'default')?.api).toBeUndefined()
  })

  eachStore('a machine without support has no connections flag', async (env) => {
    const r = await controlRig(env)
    await r.up('mac')
    const state = await r.control.dashboard.state()
    expect(state.machines.find((m) => m.id === 'mac')?.connections).toBeUndefined()
  })
})
