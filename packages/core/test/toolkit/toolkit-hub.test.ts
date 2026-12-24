import { statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect } from 'bun:test'
import type { ToolkitEntry, ToolkitImported, ToolkitStatus } from '@scherff/protocol'
import { createMachineRegistry, createToolkitSecrets, hashToken, loadToolkit } from '../../src/index'
import { controlRig } from '../control/support'
import type { ControlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'

const SECRET = 'Bearer very-secret-value-123'
const config = { agent: { path: '/agent', url: 'wss://hub.example/agent' } }

const dpb: ToolkitEntry = { id: 'dpb', name: 'dpb', kind: 'remote', upstreamUrl: 'https://dpb.example/mcp', auth: 'header', headerNames: ['Authorization'] }
const shell: ToolkitEntry = { id: 'shell', name: 'shell', kind: 'stdio', command: 'npx', args: ['-y', 'x'], envNames: ['KEY'], machines: ['mac'] }

interface Settings {
  list: ToolkitEntry[]
  proxyBase: string
  credential?: string
  stdioEnv?: Record<string, Record<string, string>>
}

const settingsOf = (r: ControlRig, machineId: string): Settings[] =>
  (r.agents[machineId]?.received ?? []).flatMap((m) => ((m as { type: string }).type === 'toolkitSettings' ? [(m as { settings: Settings }).settings] : []))

const status = (over: Partial<ToolkitStatus> = {}): ToolkitStatus => ({ credential: true, entries: [], found: [], ...over })

const foundRemote = (name: string, url: string) => ({
  provider: 'claude',
  accountId: 'default',
  name,
  kind: 'remote' as const,
  url,
  headerNames: ['Authorization'],
})

async function report(r: ControlRig, machineId: string, over: Partial<ToolkitStatus>): Promise<void> {
  r.agents[machineId]?.send({ type: 'toolkitStatus', status: status(over) })
  await until(
    () =>
      r.links.toolkitOf(machineId)?.found.length === (over.found?.length ?? 0) && r.links.toolkitOf(machineId)?.entries.length === (over.entries?.length ?? 0),
  )
}

describe('toolkit hub', () => {
  eachStore('a machine that says it supports the toolkit gets the list and a fresh proxy credential once', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length === 1)
    const first = settingsOf(r, 'mac')[0]
    expect(first).toMatchObject({ list: [], proxyBase: 'https://hub.example/agent/mcp' })
    expect(typeof first?.credential).toBe('string')
    expect(await r.store.toolkitTokens.machineOf(hashToken(first?.credential ?? ''))).toBe('mac')
    await r.down('mac')
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length === 1)
    expect(settingsOf(r, 'mac')[0]?.credential).toBeUndefined()
  })

  eachStore('a machine without the flag never gets toolkit messages or a credential', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('srv')
    await r.flow.settled()
    expect(settingsOf(r, 'srv')).toEqual([])
    expect(r.links.supportsToolkit('srv')).toBe(false)
    expect(r.links.toolkitSettings('srv', { list: [], proxyBase: '' })).toBe(false)
    expect(await r.store.toolkitTokens.has('srv')).toBe(false)
    await r.act({ type: 'toolkit.save', entry: dpb })
    await r.control.settled()
    expect(settingsOf(r, 'srv')).toEqual([])
  })

  eachStore('saving an entry stores it without secrets and sends it to online machines', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await r.up('srv', { toolkit: true })
    expect(await r.act({ type: 'toolkit.save', entry: dpb })).toEqual({ ok: true })
    expect(await r.act({ type: 'toolkit.save', entry: shell })).toEqual({ ok: true })
    await until(() => settingsOf(r, 'mac').at(-1)?.list.length === 2 && settingsOf(r, 'srv').at(-1)?.list.length === 1)
    expect(settingsOf(r, 'srv').at(-1)?.list).toEqual([dpb])
    expect(await loadToolkit(r.store.settings)).toEqual([dpb, shell])
    expect(await r.act({ type: 'toolkit.save', entry: { ...dpb, id: 'dpb2' } })).toEqual({ ok: false, code: 'toolkit_name_taken' })
    expect(await r.act({ type: 'toolkit.save', entry: { ...dpb, id: 'plain', name: 'plain', upstreamUrl: 'http://dpb.example/mcp' } })).toEqual({
      ok: false,
      code: 'toolkit_url_insecure',
    })
  })

  eachStore('secrets live only in the 600 secrets file and never in settings, events, messages, panel or logs', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await r.act({ type: 'toolkit.save', entry: dpb })
    expect(await r.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: SECRET })).toEqual({ ok: true })
    expect(await r.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Nope', value: 'x' })).toEqual({ ok: false, code: 'toolkit_secret_name' })
    expect(await r.act({ type: 'toolkit.setSecret', id: 'ghost', field: 'header', name: 'Authorization', value: 'x' })).toEqual({
      ok: false,
      code: 'toolkit_unknown',
    })
    await r.control.settled()
    expect(await r.control.toolkit.secrets.get('dpb')).toEqual({ headers: { Authorization: SECRET }, env: {} })
    expect(statSync(join(env.home, 'toolkit', 'secrets.json')).mode & 0o777).toBe(0o600)
    expect(await r.control.toolkit.panel()).toMatchObject({ entries: [{ entry: dpb, set: ['Authorization'] }] })
    const everything = JSON.stringify({
      settings: [await r.store.settings.get('toolkit')],
      events: await r.store.events.after(0, 100_000),
      messages: await r.control_(),
      panel: await r.control.toolkit.panel(),
      sent: r.agents.mac?.received.filter((m) => (m as { type: string }).type === 'toolkitSettings'),
      logged: r.logged.map(String),
    })
    expect(everything).not.toContain('very-secret-value')
    await r.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: '' })
    expect((await r.control.toolkit.panel()).entries[0]?.set).toEqual([])
  })

  eachStore('removing an entry needs a confirmation and drops its secrets', async (env) => {
    const r = await controlRig(env, { config })
    await r.act({ type: 'toolkit.save', entry: dpb })
    await r.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: SECRET })
    expect(await r.act({ type: 'toolkit.remove', id: 'dpb', confirm: false })).toEqual({ ok: false, code: 'remove_confirm' })
    expect(await r.act({ type: 'toolkit.remove', id: 'ghost', confirm: true })).toEqual({ ok: false, code: 'toolkit_unknown' })
    expect(await r.act({ type: 'toolkit.remove', id: 'dpb', confirm: true })).toEqual({ ok: true })
    expect(await loadToolkit(r.store.settings)).toEqual([])
    expect(await r.control.toolkit.secrets.get('dpb')).toEqual({ headers: {}, env: {} })
  })

  eachStore('editing an entry drops the secrets of headers it no longer has', async (env) => {
    const r = await controlRig(env, { config })
    await r.act({ type: 'toolkit.save', entry: { ...dpb, headerNames: ['Authorization', 'X-Key'] } })
    await r.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'X-Key', value: 'k' })
    await r.act({ type: 'toolkit.setSecret', id: 'dpb', field: 'header', name: 'Authorization', value: 'a' })
    await r.act({ type: 'toolkit.save', entry: dpb })
    expect((await r.control.toolkit.secrets.get('dpb')).headers).toEqual({ Authorization: 'a' })
  })

  eachStore('stdio secrets go only to the machines the entry applies to', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await r.up('srv', { toolkit: true })
    await r.act({ type: 'toolkit.save', entry: shell })
    await r.act({ type: 'toolkit.setSecret', id: 'shell', field: 'env', name: 'KEY', value: 'k1' })
    await until(() => settingsOf(r, 'mac').at(-1)?.stdioEnv?.shell?.KEY === 'k1')
    await until(() => settingsOf(r, 'srv').length >= 3)
    expect(settingsOf(r, 'srv').every((s) => s.stdioEnv === undefined && s.list.length === 0)).toBe(true)
  })

  eachStore('rotating issues a new credential, an offline machine gets one when it returns', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length === 1)
    const old = settingsOf(r, 'mac')[0]?.credential ?? ''
    expect(await r.act({ type: 'toolkit.rotateCredential', machineId: 'mac' })).toEqual({ ok: true })
    await until(() => settingsOf(r, 'mac').length === 2)
    const fresh = settingsOf(r, 'mac')[1]?.credential ?? ''
    expect(fresh).not.toBe('')
    expect(fresh).not.toBe(old)
    expect(await r.store.toolkitTokens.machineOf(hashToken(old))).toBeUndefined()
    expect(await r.store.toolkitTokens.machineOf(hashToken(fresh))).toBe('mac')
    await r.down('mac')
    expect(await r.act({ type: 'toolkit.rotateCredential', machineId: 'mac' })).toEqual({ ok: true })
    expect(await r.store.toolkitTokens.has('mac')).toBe(false)
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length === 1)
    expect(settingsOf(r, 'mac')[0]?.credential).toBeString()
    expect(await r.act({ type: 'toolkit.rotateCredential', machineId: 'nobody' })).toEqual({ ok: false, code: 'no_machine' })
  })

  eachStore('a status that says the credential is missing mints one new credential, once', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length === 1)
    await r.down('mac')
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length === 1)
    expect(settingsOf(r, 'mac')[0]?.credential).toBeUndefined()
    r.agents.mac?.send({ type: 'toolkitStatus', status: status({ credential: false }) })
    await until(() => settingsOf(r, 'mac').length === 2)
    expect(settingsOf(r, 'mac')[1]?.credential).toBeString()
    r.agents.mac?.send({ type: 'toolkitStatus', status: status({ credential: false }) })
    await r.flow.settled()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(settingsOf(r, 'mac')).toHaveLength(2)
  })

  eachStore('revoking a machine removes its proxy credential', async (env) => {
    const r = await controlRig(env, { config })
    const registry = createMachineRegistry({ store: r.store, clock: env.clock })
    const { id } = await registry.add('Laptop')
    await r.store.toolkitTokens.set(id, hashToken('t'), 1)
    expect(await registry.revoke(id)).toBe(true)
    expect(await r.store.toolkitTokens.has(id)).toBe(false)
  })

  eachStore('importing reads the entry from the machine, keeps its header values on the hub and refuses a taken name', async (env) => {
    const r = await controlRig(env, { config })
    const asked: unknown[] = []
    await r.up('mac', {
      toolkit: true,
      handlers: {
        toolkitImport: (args) => {
          asked.push(args)
          return { kind: 'remote', upstreamUrl: 'https://dpb.example/mcp', headers: { Authorization: SECRET } }
        },
      },
    })
    const act = { type: 'toolkit.import' as const, machineId: 'mac', provider: 'claude', accountId: 'default', name: 'My-DPB' }
    await report(r, 'mac', { found: [foundRemote('My-DPB', 'https://dpb.example/mcp'), foundRemote('with space', 'https://dpb.example/mcp')] })
    expect(await r.act(act)).toEqual({ ok: true })
    expect(asked).toEqual([{ provider: 'claude', accountId: 'default', name: 'My-DPB' }])
    expect(await loadToolkit(r.store.settings)).toEqual([
      { id: 'my-dpb', name: 'My-DPB', kind: 'remote', upstreamUrl: 'https://dpb.example/mcp', auth: 'header', headerNames: ['Authorization'] },
    ])
    expect((await r.control.toolkit.secrets.get('my-dpb')).headers).toEqual({ Authorization: SECRET })
    expect((await r.notices()).map((n) => n.code)).toContain('toolkit_imported')
    expect(await r.act(act)).toEqual({ ok: false, code: 'toolkit_name_taken' })
    expect(await r.act({ ...act, name: 'with space' })).toEqual({ ok: false, code: 'toolkit_invalid' })
    expect(JSON.stringify(await r.store.events.after(0, 100_000))).not.toContain('very-secret-value')
  })

  eachStore('importing a stdio server limits it to that machine and an insecure address is refused', async (env) => {
    const r = await controlRig(env, { config })
    let next: 'stdio' | 'http' = 'stdio'
    await r.up('mac', {
      toolkit: true,
      handlers: {
        toolkitImport: () =>
          next === 'stdio'
            ? { kind: 'stdio', command: 'npx', args: ['-y', 'x'], env: { KEY: 'v' } }
            : { kind: 'remote', upstreamUrl: 'http://plain.example/mcp', headers: {} },
      },
    })
    await report(r, 'mac', {
      found: [
        { provider: 'claude', accountId: 'default', name: 'shell', kind: 'stdio', command: 'npx', headerNames: [] },
        foundRemote('plain', 'http://plain.example/mcp'),
      ],
    })
    expect(await r.act({ type: 'toolkit.import', machineId: 'mac', provider: 'claude', accountId: 'default', name: 'shell' })).toEqual({ ok: true })
    expect((await loadToolkit(r.store.settings))[0]).toEqual({
      id: 'shell',
      name: 'shell',
      kind: 'stdio',
      command: 'npx',
      args: ['-y', 'x'],
      envNames: ['KEY'],
      machines: ['mac'],
    })
    next = 'http'
    expect(await r.act({ type: 'toolkit.import', machineId: 'mac', provider: 'claude', accountId: 'default', name: 'plain' })).toEqual({
      ok: false,
      code: 'toolkit_url_insecure',
    })
    expect(await loadToolkit(r.store.settings)).toHaveLength(1)
  })

  eachStore('an import is refused unless the machine reported that very entry with that very address', async (env) => {
    const r = await controlRig(env, { config })
    let reply: ToolkitImported = { kind: 'remote', upstreamUrl: 'https://169.254.169.254/latest/meta-data', headers: {} }
    await r.up('mac', { toolkit: true, handlers: { toolkitImport: () => reply } })
    const act = { type: 'toolkit.import' as const, machineId: 'mac', provider: 'claude', accountId: 'default', name: 'dpb' }
    expect(await r.act(act)).toEqual({ ok: false, code: 'toolkit_changed_since_scan' })
    await report(r, 'mac', { found: [foundRemote('dpb', 'https://dpb.example/mcp')] })
    expect(await r.act(act)).toEqual({ ok: false, code: 'toolkit_changed_since_scan' })
    expect(await r.act({ ...act, accountId: 'other' })).toEqual({ ok: false, code: 'toolkit_changed_since_scan' })
    reply = { kind: 'stdio', command: 'npx', args: [], env: {} }
    expect(await r.act(act)).toEqual({ ok: false, code: 'toolkit_changed_since_scan' })
    expect(await loadToolkit(r.store.settings)).toEqual([])
    reply = { kind: 'remote', upstreamUrl: 'https://dpb.example/mcp', headers: {} }
    expect(await r.act(act)).toEqual({ ok: true })
  })

  eachStore('overlapping credential sends for one machine are serialized so the stored token is the one delivered last', async (env) => {
    const r = await controlRig(env, { config })
    await r.act({ type: 'toolkit.save', entry: shell })
    await r.up('mac', { toolkit: true })
    await until(() => settingsOf(r, 'mac').length >= 1)
    const { secrets } = r.control.toolkit
    const original = secrets.get.bind(secrets)
    let first = true
    secrets.get = async (id: string) => {
      const slow = first
      first = false
      if (slow) await new Promise((resolve) => setTimeout(resolve, 60))
      return original(id)
    }
    const before = settingsOf(r, 'mac').length
    await Promise.all([r.act({ type: 'toolkit.rotateCredential', machineId: 'mac' }), r.act({ type: 'toolkit.rotateCredential', machineId: 'mac' })])
    await until(() => settingsOf(r, 'mac').length > before)
    await new Promise((resolve) => setTimeout(resolve, 150))
    const delivered = settingsOf(r, 'mac').flatMap((s) => (s.credential === undefined ? [] : [s.credential]))
    const last = delivered.at(-1) ?? ''
    expect(await r.store.toolkitTokens.machineOf(hashToken(last))).toBe('mac')
  })

  eachStore('settings too large for one frame are not sent and no credential is minted', async (env) => {
    const r = await controlRig(env, { config })
    const names = Array.from({ length: 32 }, (_, n) => `K${String(n)}`)
    const big = Array.from({ length: 5 }, (_, n) => ({
      id: `s${String(n)}`,
      name: `s${String(n)}`,
      kind: 'stdio' as const,
      command: 'x',
      args: [],
      envNames: names,
      machines: 'all' as const,
    }))
    const secrets = createToolkitSecrets(env.home)
    for (const entry of big) await r.act({ type: 'toolkit.save', entry })
    for (const entry of big) await secrets.replace(entry.id, { headers: {}, env: Object.fromEntries(names.map((name) => [name, 'v'.repeat(8192)])) })
    await r.up('mac', { toolkit: true })
    await r.flow.settled()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(settingsOf(r, 'mac')).toEqual([])
    expect(await r.store.toolkitTokens.has('mac')).toBe(false)
  })

  eachStore('settings that are too large only in bytes are not sent, the owner is told, and the other machines still get theirs', async (env) => {
    const r = await controlRig(env, { config })
    const names = Array.from({ length: 20 }, (_, n) => `K${String(n)}`)
    const big = Array.from({ length: 4 }, (_, n) => ({
      id: `s${String(n)}`,
      name: `s${String(n)}`,
      kind: 'stdio' as const,
      command: 'x',
      args: [],
      envNames: names,
      machines: ['mac'],
    }))
    for (const entry of big) await r.act({ type: 'toolkit.save', entry })
    const secrets = createToolkitSecrets(env.home)
    for (const entry of big) await secrets.replace(entry.id, { headers: {}, env: Object.fromEntries(names.map((name) => [name, 'é'.repeat(8192)])) })
    await r.up('mac', { toolkit: true })
    await r.up('srv', { toolkit: true })
    await until(() => settingsOf(r, 'srv').length === 1)
    await r.act({ type: 'toolkit.save', entry: dpb })
    await until(
      () =>
        settingsOf(r, 'srv')
          .at(-1)
          ?.list.some((entry) => entry.id === 'dpb') === true,
    )
    expect(settingsOf(r, 'mac').some((s) => s.list.length === 4)).toBe(false)
    expect((await r.notices()).find((n) => n.code === 'toolkit_too_large')?.params).toMatchObject({ machine: 'MacBook' })
  })

  eachStore('replace and forget go to the machine and import needs a machine that supports the toolkit', async (env) => {
    const r = await controlRig(env, { config })
    const calls: string[] = []
    await r.up('mac', {
      toolkit: true,
      handlers: {
        toolkitReplace: (args) => {
          calls.push(`replace ${args.name}`)
          return { backup: '/b/file.json' }
        },
        toolkitForget: (args) => void calls.push(`forget ${args.name}`),
      },
    })
    await r.up('srv')
    await r.act({ type: 'toolkit.save', entry: dpb })
    const target = { machineId: 'mac', provider: 'claude', accountId: 'default' }
    expect(await r.act({ type: 'toolkit.replace', id: 'dpb', ...target })).toEqual({ ok: false, code: 'toolkit_replace_stale' })
    await report(r, 'mac', { entries: [{ id: 'dpb', provider: 'claude', accountId: 'default', state: 'changed' }] })
    expect(await r.act({ type: 'toolkit.replace', id: 'dpb', ...target })).toEqual({ ok: false, code: 'toolkit_replace_changed' })
    expect(calls).toEqual([])
    await report(r, 'mac', { entries: [{ id: 'dpb', provider: 'claude', accountId: 'default', state: 'clash' }] })
    expect(await r.act({ type: 'toolkit.replace', id: 'dpb', ...target })).toEqual({ ok: true })
    expect(await r.act({ type: 'toolkit.forget', name: 'dpb', ...target })).toEqual({ ok: true })
    expect(calls).toEqual(['replace dpb', 'forget dpb'])
    expect((await r.notices()).find((n) => n.code === 'toolkit_replaced')?.params).toMatchObject({ name: 'dpb', backup: '/b/file.json' })
    expect(await r.act({ type: 'toolkit.replace', id: 'ghost', ...target })).toEqual({ ok: false, code: 'toolkit_unknown' })
    expect(await r.act({ type: 'toolkit.replace', id: 'dpb', ...target, machineId: 'srv' })).toEqual({ ok: false, code: 'toolkit_no_machine_support' })
    expect(await r.act({ type: 'toolkit.forget', name: 'dpb', ...target, machineId: 'gone' })).toEqual({ ok: false, code: 'no_machine' })
  })

  eachStore('the dashboard carries the entry list, the issued machines and each machine status without secrets', async (env) => {
    const r = await controlRig(env, { config })
    await r.up('mac', { toolkit: true })
    await r.act({ type: 'toolkit.save', entry: dpb })
    const found = {
      provider: 'claude',
      accountId: 'default',
      name: 'dpb',
      kind: 'remote' as const,
      url: 'https://dpb.example/mcp',
      headerNames: ['Authorization'],
    }
    r.agents.mac?.send({
      type: 'toolkitStatus',
      status: status({ found: [found], entries: [{ id: 'dpb', provider: 'claude', accountId: 'default', state: 'clash' }] }),
    })
    await until(async () => (await r.dashboards()).at(-1)?.state.machines[0]?.toolkit !== undefined)
    const state = (await r.dashboards()).at(-1)?.state
    expect(state?.toolkit).toEqual({
      entries: [{ entry: dpb, set: [] }],
      proxyBase: 'https://hub.example/agent/mcp',
      issued: ['mac'],
      plugins: { installed: [] },
    })
    expect(state?.machines[0]?.toolkit).toEqual(status({ found: [found], entries: [{ id: 'dpb', provider: 'claude', accountId: 'default', state: 'clash' }] }))
  })

  eachStore('the proxy token table holds one token per machine and finds a machine by hash', async (env) => {
    const { toolkitTokens } = await env.open()
    await toolkitTokens.set('mac', 'h1', 10)
    await toolkitTokens.set('srv', 'h2', 11)
    expect(await toolkitTokens.machineOf('h1')).toBe('mac')
    await toolkitTokens.set('mac', 'h3', 12)
    expect(await toolkitTokens.machineOf('h1')).toBeUndefined()
    expect(await toolkitTokens.machineOf('h3')).toBe('mac')
    expect(await toolkitTokens.remove('mac')).toBe(true)
    expect(await toolkitTokens.remove('mac')).toBe(false)
    expect(await toolkitTokens.has('srv')).toBe(true)
  })
})
