import { statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import type { Account } from '@scherff/protocol'
import { saveConnections } from '../../src/index'
import { chosenAccount } from '../../src/control/common'
import { maskSecrets } from '../../src/util/log'
import { eachStore } from '../support/stores'
import { until } from '../support/helpers'
import { ACCOUNTS, controlRig, live } from './support'

import { ACCOUNTS_WITH_API, HUB, KEY, LOCAL, MODELS, config, everythingStored, fakeModels, save, saved, sentOf, start, stored } from './connections-support'

describe('connection.save', () => {
  eachStore('refuses a missing key, or a missing address for an OpenAI compatible one, without any upstream call', async (env) => {
    const models = fakeModels()
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    expect(await r.act({ type: 'connection.save', kind: 'anthropic', label: 'No key' })).toMatchObject({ ok: false, code: 'connection_key_required' })
    expect(await r.act({ type: 'connection.save', kind: 'gemini', label: 'No key', baseUrl: LOCAL })).toMatchObject({
      ok: false,
      code: 'connection_key_required',
    })
    expect(await r.act({ type: 'connection.save', kind: 'openai', label: 'No address', key: KEY })).toMatchObject({
      ok: false,
      code: 'connection_url_required',
    })
    expect(models.calls).toHaveLength(0)
    expect(await stored(r)).toEqual([])
  })
  eachStore('answers connection_url_invalid for a public address, a hostname over http and credentials, and accepts a local ip over http', async (env) => {
    const models = fakeModels(() => Response.json({ type: 'message' }))
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    for (const baseUrl of ['http://203.0.113.5/v1', 'http://models.example/v1', 'ftp://127.0.0.1/v1', 'https://user:pw@models.example/v1', 'not a url']) {
      expect(await r.act({ type: 'connection.save', kind: 'openai', label: 'Bad', baseUrl })).toMatchObject({ ok: false, code: 'connection_url_invalid' })
    }
    expect(models.calls).toHaveLength(0)
    expect(await stored(r)).toEqual([])
    expect(await r.act({ type: 'connection.save', kind: 'openai', label: 'Good', baseUrl: LOCAL })).toEqual({ ok: true })
  })
  eachStore('answers connection_context_invalid for a context outside the range', async (env) => {
    const models = fakeModels()
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    for (const context of [500, 20_000_000, 1000.5]) {
      expect(await r.act({ type: 'connection.save', kind: 'gemini', label: 'Ctx', key: KEY, context })).toMatchObject({
        ok: false,
        code: 'connection_context_invalid',
      })
    }
    expect(models.calls).toHaveLength(0)
    expect(await stored(r)).toEqual([])
  })
  eachStore('checks the key upstream and keeps it only in the secrets file', async (env) => {
    const models = fakeModels()
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    expect(await r.act(save())).toEqual({ ok: true })
    await r.control.settled()
    expect(models.calls).toHaveLength(1)
    expect(models.calls[0]?.url).toBe('https://api.anthropic.com/v1/models?limit=1')
    expect(models.calls[0]?.init.redirect).toBe('manual')
    expect(new Headers(models.calls[0]?.init.headers).get('x-api-key')).toBe(KEY)
    const [entry] = await stored(r)
    expect(entry).toMatchObject({ kind: 'anthropic', label: 'Work key', off: [] })
    expect(entry?.id).toMatch(/^[0-9a-f]{8}$/)
    expect((await r.control.connections.secrets.get(entry?.id ?? '')).headers).toEqual({ 'x-api-key': KEY })
    expect(statSync(join(env.home, 'connections', 'secrets.json')).mode & 0o777).toBe(0o600)
    expect(await everythingStored(r)).not.toContain(KEY)
    expect(JSON.stringify(await r.dashboards())).not.toContain(KEY)
    expect(JSON.stringify(await r.control.connections.panel())).not.toContain(KEY)
    await until(() => sentOf(r, 'mac').at(-1)?.connections?.length === 1)
  })

  eachStore('refuses a name that a stored connection or another account already uses, ignoring case', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    await r.up('mac', {
      ...HUB,
      accounts: [
        { id: 'default', isDefault: true, email: 'me@x' },
        { id: 'ab12cd34', isDefault: false, label: 'Taken label' },
      ],
    })
    await saved(r)
    expect(await r.act(save('work KEY'))).toEqual({ ok: false, code: 'connection_name_taken' })
    expect(await r.act(save('taken LABEL'))).toEqual({ ok: false, code: 'connection_name_taken' })
    expect(await r.act(save('ME@x'))).toEqual({ ok: false, code: 'connection_name_taken' })
    expect(await stored(r)).toHaveLength(1)
  })

  eachStore('a hub account of a removed connection on an offline machine does not block its name', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const id = await saved(r)
    const hubAccount: Account = { id, isDefault: false, label: 'Work key', api: { kind: 'anthropic', models: MODELS, hub: true } }
    await r.up('mac', { ...HUB, accounts: [...ACCOUNTS, hubAccount] })
    expect(await r.act(save('Work key'))).toEqual({ ok: false, code: 'connection_name_taken' })
    expect(await r.act({ type: 'connection.remove', id, confirm: true })).toEqual({ ok: true })
    expect(await r.act(save('Work key'))).toEqual({ ok: true })
  })

  eachStore('an unreadable list is never sent, shown as empty or overwritten', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const broken = JSON.stringify([{ id: 'aaaa0001', kind: 'from-the-future', label: 'Work key', off: [] }])
    await r.store.settings.set('connections', broken)
    await r.up('mac', HUB)
    await until(() => sentOf(r, 'mac').length > 0)
    expect(sentOf(r, 'mac').every((frame) => frame.connections === undefined)).toBe(true)
    expect(await r.control.connections.panel()).toBeUndefined()
    expect(await r.act(save('Other'))).toEqual({ ok: false, code: 'not_ready' })
    expect(await r.act({ type: 'connection.remove', id: 'aaaa0001', confirm: true })).toEqual({ ok: false, code: 'not_ready' })
    expect(await r.act({ type: 'connection.setMachine', id: 'aaaa0001', machineId: 'mac', on: false })).toEqual({ ok: false, code: 'not_ready' })
    expect(await r.store.settings.get('connections')).toBe(broken)
  })

  eachStore('refuses a 33rd connection', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const many = Array.from({ length: 32 }, (_, i) => ({ id: i.toString(16).padStart(8, '0'), kind: 'anthropic' as const, label: `k${String(i)}`, off: [] }))
    await saveConnections(r.store.settings, many)
    expect(await r.act(save('one more'))).toEqual({ ok: false, code: 'connection_limit' })
    expect(await stored(r)).toHaveLength(32)
  })

  eachStore('a rejected key stores nothing and a failing check is told apart', async (env) => {
    let status = 401
    let fail = false
    const models = fakeModels(() => {
      if (fail) throw new Error(`fetch failed for x-api-key: ${KEY}`)
      return new Response(`{"error":"${KEY}"}`, { status, headers: status >= 300 && status < 400 ? { location: 'https://elsewhere.example' } : {} })
    })
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    expect(await r.act(save())).toEqual({ ok: false, code: 'connection_key_rejected' })
    status = 403
    expect(await r.act(save())).toEqual({ ok: false, code: 'connection_key_rejected' })
    for (const other of [500, 429, 302]) {
      status = other
      expect(await r.act(save())).toEqual({ ok: false, code: 'connection_unreachable' })
    }
    fail = true
    expect(await r.act(save())).toEqual({ ok: false, code: 'connection_unreachable' })
    await r.control.settled()
    expect(await stored(r)).toEqual([])
    expect(await r.store.settings.get('connections')).toBeUndefined()
    expect(await everythingStored(r)).not.toContain(KEY)
    expect(JSON.stringify(await r.dashboards())).not.toContain(KEY)
  })

  eachStore('two saves at once and a save during a remove keep every entry', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const first = await saved(r, 'first')
    const results = await Promise.all([r.act(save('a')), r.act(save('b')), r.act({ type: 'connection.remove', id: first, confirm: true }), r.act(save('c'))])
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }, { ok: true }])
    const labels = (await stored(r)).map((c) => c.label).sort()
    expect(labels).toEqual(['a', 'b', 'c'])
    for (const c of await stored(r)) expect((await r.control.connections.secrets.get(c.id)).headers['x-api-key']).toBe(KEY)
    expect((await r.control.connections.secrets.get(first)).headers).toEqual({})
  })

  eachStore('a failed write of the list takes the secret out again', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const original = r.store.settings.set.bind(r.store.settings)
    r.store.settings.set = (key: string, value: string) => (key === 'connections' ? Promise.reject(new Error(`disk ${KEY}`)) : original(key, value))
    const answer = await r.act(save())
    expect(answer.ok).toBe(false)
    r.store.settings.set = original
    expect(await stored(r)).toEqual([])
    const file = await Bun.file(join(env.home, 'connections', 'secrets.json')).text()
    expect(file).not.toContain(KEY)
    expect(await everythingStored(r)).not.toContain(KEY)
  })
})

describe('delivery to machines', () => {
  eachStore('a machine that connects later gets the list, the model base and its credential, even with no MCP items', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const id = await saved(r)
    await r.up('mac', HUB)
    await until(() => sentOf(r, 'mac').length >= 1)
    const first = sentOf(r, 'mac')[0]
    expect(first?.list).toEqual([])
    expect(first?.credential).toBeString()
    expect(first?.connections).toEqual([{ id, kind: 'anthropic', label: 'Work key' }])
    expect(JSON.stringify(sentOf(r, 'mac'))).not.toContain(KEY)
  })

  eachStore('a switched off machine gets the list without it and a new machine is on by default', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const id = await saved(r)
    await r.up('mac', HUB)
    await r.up('srv', HUB)
    await until(() => sentOf(r, 'mac').at(-1)?.connections?.length === 1 && sentOf(r, 'srv').at(-1)?.connections?.length === 1)
    expect(await r.act({ type: 'connection.setMachine', id, machineId: 'srv', on: false })).toEqual({ ok: true })
    await until(() => sentOf(r, 'srv').at(-1)?.connections?.length === 0)
    expect(sentOf(r, 'mac').at(-1)?.connections).toHaveLength(1)
    expect((await r.control.connections.panel())?.[0]?.off).toEqual(['srv'])
    expect(await r.act({ type: 'connection.setMachine', id, machineId: 'srv', on: true })).toEqual({ ok: true })
    await until(() => sentOf(r, 'srv').at(-1)?.connections?.length === 1)
    expect((await r.control.connections.panel())?.[0]?.off).toEqual([])
    expect(await r.act({ type: 'connection.setMachine', id: 'deadbeef', machineId: 'srv', on: false })).toEqual({ ok: false, code: 'connection_unknown' })
    expect(await r.act({ type: 'connection.setMachine', id, machineId: 'nobody', on: false })).toEqual({ ok: false, code: 'no_machine' })
  })

  eachStore('an agent without the hub flag gets no connections', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    await saved(r)
    await r.up('old', { toolkit: true, connections: true })
    await until(() => sentOf(r, 'old').length >= 1)
    await r.act(save('another'))
    await r.control.settled()
    for (const frame of sentOf(r, 'old')) {
      expect(frame.connections).toBeUndefined()
    }
    expect(r.links.supportsHubConnections('old')).toBe(false)
  })

  eachStore('a full list of 32 is delivered', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const big = Array.from({ length: 32 }, (_, i) => ({ id: i.toString(16).padStart(8, '0'), kind: 'anthropic' as const, label: 'x'.repeat(60), off: [] }))
    await saveConnections(r.store.settings, big)
    await r.up('mac', HUB)
    await until(() => sentOf(r, 'mac').length >= 1)
    expect(sentOf(r, 'mac')[0]?.connections).toHaveLength(32)
  })
})

describe('connection.remove and setMachine', () => {
  eachStore('remove needs a confirmation, drops the secret first from the list and tells machines', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const id = await saved(r)
    await r.up('mac', HUB)
    await until(() => sentOf(r, 'mac').at(-1)?.connections?.length === 1)
    expect(await r.act({ type: 'connection.remove', id, confirm: false })).toEqual({ ok: false, code: 'remove_confirm' })
    expect(await r.act({ type: 'connection.remove', id: 'deadbeef', confirm: true })).toEqual({ ok: false, code: 'connection_unknown' })
    const seen: boolean[] = []
    const get = r.control.connections.secrets.remove.bind(r.control.connections.secrets)
    r.control.connections.secrets.remove = async (target) => {
      seen.push((await stored(r)).some((c) => c.id === target))
      return get(target)
    }
    expect(await r.act({ type: 'connection.remove', id, confirm: true })).toEqual({ ok: true })
    expect(seen).toEqual([false])
    expect(await stored(r)).toEqual([])
    expect((await r.control.connections.secrets.get(id)).headers).toEqual({})
    await until(() => sentOf(r, 'mac').at(-1)?.connections?.length === 0)
  })

  eachStore('an open session using the connection blocks remove on any machine and turning off on its machine', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const id = await saved(r)
    await r.up('mac', { ...HUB, sessions: [live('t1', { sessionId: 'cafe0001', account: id })] })
    await r.up('srv', HUB)
    expect(await r.act({ type: 'connection.remove', id, confirm: true })).toMatchObject({ ok: false, code: 'connection_in_use' })
    expect(await r.act({ type: 'connection.setMachine', id, machineId: 'mac', on: false })).toMatchObject({ ok: false, code: 'connection_in_use' })
    expect(await r.act({ type: 'connection.setMachine', id, machineId: 'srv', on: false })).toEqual({ ok: true })
    expect(await stored(r)).toHaveLength(1)
    expect((await r.control.connections.secrets.get(id)).headers['x-api-key']).toBe(KEY)
  })

  eachStore('account.remove on a hub account is refused', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const hubAccount: Account = { id: 'deadbeef', isDefault: false, label: 'Work key', api: { kind: 'anthropic', models: MODELS, hub: true } }
    await r.up('mac', { ...HUB, accounts: [...ACCOUNTS, hubAccount] })
    expect(await r.act({ type: 'account.remove', machineId: 'mac', provider: 'claude', accountId: 'deadbeef', confirm: true })).toEqual({
      ok: false,
      code: 'connection_unknown',
    })
    expect(r.commands('mac', 'accountRemove')).toEqual([])
  })
})

test('the hub log masks an Anthropic key', () => {
  expect(maskSecrets(`x ${KEY} y`)).toBe('x sk-*** y')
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

  eachStore('lists the hub connections, without keys, and flags a machine that supports them', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels().fetch })
    const id = await saved(r)
    await r.up('mac', HUB)
    await r.up('old', { connections: true })
    await r.control.dashboard.settled()
    const state = await r.control.dashboard.state()
    expect(state.connections).toEqual([{ id, kind: 'anthropic', label: 'Work key', off: [] }])
    expect(state.machines.find((m) => m.id === 'mac')?.hubConnections).toBe(true)
    expect(state.machines.find((m) => m.id === 'old')?.hubConnections).toBeUndefined()
    expect(JSON.stringify(state)).not.toContain(KEY)
  })
})

describe('connection.setCheck', () => {
  eachStore('a new connection starts with both off and keeps what is switched on, a Claude key has no checks', async (env) => {
    const models = fakeModels(() => Response.json({ type: 'message' }))
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    await r.act({ type: 'connection.save', kind: 'openai', label: 'Local', baseUrl: LOCAL, context: 32_000 })
    await r.act(save())
    const [local, claude] = await stored(r)
    const checksOf = async () => (await r.control.connections.panel())?.map((panel) => panel.checks)
    expect(await checksOf()).toEqual([{ auto: false, jev: false, ask: true }, undefined])
    expect(await r.act({ type: 'connection.setCheck', id: local?.id ?? '', check: 'auto', on: true })).toEqual({ ok: true })
    expect(await r.act({ type: 'connection.setCheck', id: local?.id ?? '', check: 'ask', on: false })).toEqual({ ok: true })
    expect(await checksOf()).toEqual([{ auto: true, jev: false, ask: false }, undefined])
    expect(await r.act({ type: 'connection.setCheck', id: claude?.id ?? '', check: 'auto', on: true })).toMatchObject({ code: 'connection_unknown' })
    expect(await r.control.connections.forMachine('mac')).not.toContainEqual(expect.objectContaining({ checks: expect.anything() as unknown }))
  })
})
