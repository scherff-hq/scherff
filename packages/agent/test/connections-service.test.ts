import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountEntry } from '../src/index'
import { accountEnv, listAccounts } from '../src/accounts/accounts'
import { ConnectionService } from '../src/connections/connection-service'
import { ModelMonitor } from '../src/connections/model-monitor'
import { ClaudeWriter } from '../src/toolkit/writers/claude'
import { accountRoots } from './support/accounts'
import { cleanupDirs } from './support/sessions'
import { fakeClaude, put, REMOTE, toolkitRoots } from './support/toolkit'

afterEach(cleanupDirs)

const KEY = 'sk-ant-test-0000000000000000'
const OTHER_KEY = 'sk-ant-test-1111111111111111'
const BASE = 'https://hub.example/agent/model'
const ONE = { id: 'aaaa0001', kind: 'anthropic' as const, label: 'Work API' }
const TWO = { id: 'aaaa0002', kind: 'anthropic' as const, label: 'Team API' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function rig(accounts: AccountEntry[] = [], busy: string[] = []) {
  const roots = accountRoots(accounts)
  const calls: { url: string; key: string | undefined }[] = []
  const fetchFn = ((url: string, init?: RequestInit) => {
    calls.push({ url, key: (init?.headers as Record<string, string> | undefined)?.['x-api-key'] })
    return Promise.resolve(json({ data: [{ id: 'm1', display_name: 'Model One' }], has_more: false }))
  }) as unknown as typeof fetch
  const models = new ModelMonitor({ accounts: () => listAccounts({ scherffHome: roots.scherffHome }), fetch: fetchFn })
  const errors: unknown[] = []
  const state = { changed: 0, refreshed: 0, busy: new Set(busy), hubUrl: 'wss://hub.example/agent', settled: true }
  const make = () =>
    new ConnectionService({
      scherffHome: roots.scherffHome,
      home: roots.home,
      hubUrl: state.hubUrl,
      models: {
        refresh: (force?: boolean) => {
          state.refreshed += 1
          return models.refresh(force)
        },
        get: (id: string) => models.get(id),
      },
      inUse: (id) => state.busy.has(id),
      settled: () => state.settled,
      onChanged: () => {
        state.changed += 1
      },
      onError: (e) => {
        errors.push(e)
      },
    })
  const service = make()
  const config = () => readFileSync(join(roots.scherffHome, 'agent.json'), 'utf8')
  const entries = () => (JSON.parse(config()) as { accounts: AccountEntry[] }).accounts
  const folders = () => (existsSync(join(roots.scherffHome, 'accounts')) ? readdirSync(join(roots.scherffHome, 'accounts')).sort() : [])
  const dir = (id: string) => join(roots.scherffHome, 'accounts', id)
  const sync = (connections = [ONE], credential = KEY) => {
    service.sync({ connections, credential })
  }
  return { ...roots, calls, service, make, models, errors, state, config, entries, folders, dir, sync }
}

const HUB_ENTRY = (c: typeof ONE): AccountEntry => ({ id: c.id, label: c.label, api: { kind: c.kind, hub: { base: BASE } } })

describe('hub connection sync', () => {
  test('a missing connection gets a folder with the machine credential, an entry and a report', () => {
    const r = rig()
    r.sync()
    expect(r.errors).toEqual([])
    expect(r.entries()).toEqual([HUB_ENTRY(ONE)])
    const file = join(r.dir(ONE.id), '.claude.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const own = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(own.primaryApiKey).toBe(KEY)
    expect(own.hasCompletedOnboarding).toBe(true)
    expect(own.customApiKeyResponses).toEqual({ approved: [KEY.slice(-20)], rejected: [] })
    for (const name of ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands', 'plugins', 'projects'])
      expect(lstatSync(join(r.dir(ONE.id), name)).isSymbolicLink()).toBe(true)
    expect(r.config()).not.toContain(KEY)
    expect(r.state.changed).toBe(1)
    expect(r.state.refreshed).toBe(1)
  })

  test('a second equal sync writes nothing and reports nothing', () => {
    const r = rig()
    r.sync()
    const key = join(r.dir(ONE.id), '.claude.json')
    const before = [statSync(key).ino, statSync(join(r.scherffHome, 'agent.json')).ino]
    r.sync()
    expect([statSync(key).ino, statSync(join(r.scherffHome, 'agent.json')).ino]).toEqual(before)
    expect(r.state.changed).toBe(1)
    expect(r.state.refreshed).toBe(1)
  })

  test('a changed credential is rewritten and a changed label or hub address is updated', () => {
    const r = rig()
    r.sync()
    r.sync([ONE], OTHER_KEY)
    const own = JSON.parse(readFileSync(join(r.dir(ONE.id), '.claude.json'), 'utf8')) as { primaryApiKey: string }
    expect(own.primaryApiKey).toBe(OTHER_KEY)
    r.state.hubUrl = 'ws://127.0.0.1:7787/agent/'
    r.make().sync({ connections: [{ ...ONE, label: 'Renamed' }], credential: OTHER_KEY })
    expect(r.entries()).toEqual([{ id: ONE.id, label: 'Renamed', api: { kind: 'anthropic', hub: { base: 'http://127.0.0.1:7787/agent/model' } } }])
    expect(r.state.changed).toBe(3)
  })

  test('an empty list removes hub accounts and their folders and nothing else', () => {
    const subscription: AccountEntry = { id: 'eeee0001', email: 'me@example.com' }
    const machineOnly: AccountEntry = { id: 'eeee0002', label: 'Old API', api: { kind: 'anthropic' } }
    const r = rig([subscription, machineOnly])
    put(join(r.dir('eeee0002'), '.claude.json'), JSON.stringify({ primaryApiKey: KEY }))
    r.sync([ONE, TWO])
    expect(r.folders()).toEqual(['aaaa0001', 'aaaa0002', 'eeee0001', 'eeee0002'])
    r.sync([TWO])
    expect(r.folders()).toEqual(['aaaa0002', 'eeee0001', 'eeee0002'])
    r.sync([])
    expect(r.folders()).toEqual(['eeee0001', 'eeee0002'])
    expect(r.entries()).toEqual([subscription, machineOnly])
    expect(existsSync(join(r.dir('eeee0002'), '.claude.json'))).toBe(true)
  })

  test('nothing is removed until the sessions had time to report after a start', () => {
    const r = rig()
    r.sync()
    r.state.settled = false
    const restarted = r.make()
    restarted.sync({ connections: [], credential: KEY })
    expect(r.folders()).toEqual([ONE.id])
    restarted.sweep()
    expect(r.folders()).toEqual([ONE.id])
    r.state.settled = true
    restarted.sweep()
    expect(r.folders()).toEqual([])
    expect(r.entries()).toEqual([])
  })

  test('an account used by a live session stays until the session ends', () => {
    const r = rig([], [ONE.id])
    r.sync([ONE])
    r.sync([])
    expect(r.entries()).toEqual([HUB_ENTRY(ONE)])
    expect(existsSync(r.dir(ONE.id))).toBe(true)
    r.service.sweep()
    expect(r.folders()).toEqual([ONE.id])
    r.state.busy.clear()
    r.service.sweep()
    expect(r.folders()).toEqual([])
    expect(r.entries()).toEqual([])
  })

  test('a deferred removal is dropped when the connection comes back', () => {
    const r = rig([], [ONE.id])
    r.sync([ONE])
    r.sync([])
    r.sync([ONE])
    r.state.busy.clear()
    r.service.sweep()
    expect(r.entries()).toEqual([HUB_ENTRY(ONE)])
  })

  test('an id owned by another kind of account is skipped and reported without touching it', () => {
    const own: AccountEntry = { id: ONE.id, label: 'Mine', api: { kind: 'anthropic' } }
    const r = rig([own])
    put(join(r.dir(ONE.id), '.claude.json'), JSON.stringify({ primaryApiKey: OTHER_KEY }))
    r.sync([ONE, TWO])
    expect(r.errors).toHaveLength(1)
    expect(String(r.errors[0])).not.toContain(KEY)
    expect(r.entries()).toEqual([own, HUB_ENTRY(TWO)])
    expect(readFileSync(join(r.dir(ONE.id), '.claude.json'), 'utf8')).toContain(OTHER_KEY)
    r.sync([])
    expect(r.entries()).toEqual([own])
    expect(existsSync(r.dir(ONE.id))).toBe(true)
  })

  test('a hub folder that is not the provisioned path is never deleted', () => {
    const r = rig()
    r.sync([ONE])
    const outside = join(r.root, 'precious')
    mkdirSync(outside)
    put(join(outside, 'note'), 'keep')
    rmSync(r.dir(ONE.id), { recursive: true })
    symlinkSync(outside, r.dir(ONE.id))
    r.sync([])
    expect(readFileSync(join(outside, 'note'), 'utf8')).toBe('keep')
    expect(r.errors.length).toBeGreaterThan(0)
  })

  test('a failure while registering leaves no folder and no credential in any error', () => {
    const r = rig()
    put(join(r.scherffHome, 'agent.json'), '{ broken')
    r.sync()
    expect(r.errors.length).toBeGreaterThan(0)
    expect(r.errors.map((e) => (e instanceof Error ? e.message : String(e))).join('\n')).not.toContain(KEY)
    expect(r.folders()).toEqual([])
  })

  test('the credential never reaches a process argument or the environment of a session', () => {
    const r = rig()
    r.sync()
    const account = listAccounts({ scherffHome: r.scherffHome }).find((a) => a.id === ONE.id)
    expect(JSON.stringify(accountEnv(account ?? { id: '', isDefault: true }))).not.toContain(KEY)
  })

  test('hub accounts survive an agent restart while the hub is offline', () => {
    const r = rig()
    r.sync()
    const restarted = r.make()
    expect(restarted.apiOf(ONE.id)).toEqual({ kind: 'anthropic', models: [], hub: true })
    const account = listAccounts({ scherffHome: r.scherffHome }).find((a) => a.id === ONE.id)
    expect(account).toEqual({ id: ONE.id, dir: r.dir(ONE.id), isDefault: false, label: ONE.label, api: { kind: 'anthropic', hub: { base: BASE } } })
    expect(accountEnv(account ?? { id: '', isDefault: true }).ANTHROPIC_BASE_URL).toBe(`${BASE}/${ONE.id}`)
  })

  test('models are requested through the hub with the machine credential', async () => {
    const r = rig()
    r.sync()
    await r.models.refresh(true)
    expect(r.calls.map((c) => c.url)).toEqual([`${BASE}/${ONE.id}/v1/models?limit=100`])
    expect(r.calls[0]?.key).toBe(KEY)
    expect(r.service.apiOf(ONE.id)).toEqual({ kind: 'anthropic', models: [{ id: 'm1', label: 'Model One' }], hub: true })
  })
})

describe('connection account folder', () => {
  test('a hub account env points at the hub, a machine-only API account clears the base and a subscription account has none', () => {
    expect(accountEnv({ id: 'c1', dir: '/acc/c1', isDefault: false, api: { kind: 'anthropic', hub: { base: BASE } } })).toEqual({
      CLAUDE_CONFIG_DIR: '/acc/c1',
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_BASE_URL: `${BASE}/c1`,
      ANTHROPIC_AUTH_TOKEN: undefined,
    })
    const own = accountEnv({ id: 'c2', dir: '/acc/c2', isDefault: false, api: { kind: 'anthropic' } })
    expect(own).toEqual({ CLAUDE_CONFIG_DIR: '/acc/c2', ANTHROPIC_API_KEY: undefined, ANTHROPIC_BASE_URL: undefined })
    expect('ANTHROPIC_BASE_URL' in own).toBe(true)
    const subscription = accountEnv({ id: 'a1', dir: '/acc/a1', isDefault: false })
    expect(subscription).toEqual({ CLAUDE_CONFIG_DIR: '/acc/a1' })
    expect('ANTHROPIC_BASE_URL' in subscription).toBe(false)
    expect(accountEnv({ id: 'default', isDefault: true })).toEqual({ CLAUDE_CONFIG_DIR: undefined })
  })

  test('writing a toolkit entry keeps the credential and mode 0600', async () => {
    const r = rig()
    r.sync()
    const roots = toolkitRoots()
    const fake = fakeClaude(roots.home)
    const dir = r.dir(ONE.id)
    const writer = new ClaudeWriter({ ...roots.ctx, exec: fake.exec }, { id: ONE.id, dir, isDefault: false }, join(dir, '.claude.json'), dir)
    expect((await writer.apply([REMOTE], roots.manifest())).map((x) => x.state)).toEqual(['written'])
    const file = join(dir, '.claude.json')
    expect((JSON.parse(readFileSync(file, 'utf8')) as { primaryApiKey?: string }).primaryApiKey).toBe(KEY)
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
})

describe('refreshing models on demand', () => {
  test('asks again for lists that failed or are empty and shares the queued retry', async () => {
    const asked: unknown[][] = []
    const service = new ConnectionService({
      scherffHome: '/nowhere',
      home: '/nowhere',
      hubUrl: 'wss://hub.example/agent',
      models: {
        get: () => ({ kind: 'gemini', models: [] }),
        refresh: (force?: boolean, retryFailed?: boolean) => {
          asked.push([force, retryFailed])
          return Promise.resolve()
        },
      },
      inUse: () => false,
      settled: () => true,
      onChanged: () => undefined,
      onError: () => undefined,
    })
    await service.refreshModels()
    expect(asked).toEqual([[false, true]])
  })
})
