import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountEntry } from '../src/index'
import { accountEnv, listAccounts } from '../src/accounts/accounts'
import { ConnectionService } from '../src/connections/connection-service'
import { ModelMonitor } from '../src/connections/model-monitor'
import { ClaudeWriter } from '../src/toolkit/writers/claude'
import { accountRoots } from './support/accounts'
import { failureOf } from './support/failure'
import { cleanupDirs } from './support/sessions'
import { fakeClaude, put, REMOTE, toolkitRoots } from './support/toolkit'

afterEach(cleanupDirs)

const KEY = 'sk-ant-test-0000000000000000'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function rig(
  respond: () => Response | Promise<Response> = () => json({ data: [{ id: 'm1', display_name: 'Model One' }], has_more: false }),
  accounts: AccountEntry[] = [],
  onAdded: () => void = () => undefined,
) {
  const roots = accountRoots(accounts)
  const calls: string[] = []
  const fetchFn = (async (url: string) => {
    calls.push(url)
    return respond()
  }) as unknown as typeof fetch
  let n = 0
  const models = new ModelMonitor({ accounts: () => listAccounts({ scherffHome: roots.scherffHome }), fetch: fetchFn })
  const service = new ConnectionService({
    scherffHome: roots.scherffHome,
    home: roots.home,
    fetch: fetchFn,
    models,
    onAdded,
    newId: () => `c000000${String(++n)}`,
  })
  const config = () => readFileSync(join(roots.scherffHome, 'agent.json'), 'utf8')
  const folders = () => (existsSync(join(roots.scherffHome, 'accounts')) ? readdirSync(join(roots.scherffHome, 'accounts')).sort() : [])
  return { ...roots, calls, service, config, folders }
}

describe('connection service', () => {
  test('adding stores the key only in the account folder', async () => {
    const r = rig()
    const { accountId } = await r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY })
    const entries = (JSON.parse(r.config()) as { accounts: unknown[] }).accounts
    expect(entries).toEqual([{ id: accountId, label: 'Work API', api: { kind: 'anthropic' } }])
    expect(r.config()).not.toContain(KEY)
    const dir = join(r.scherffHome, 'accounts', accountId)
    const file = join(dir, '.claude.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const own = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(own.hasCompletedOnboarding).toBe(true)
    expect(own.primaryApiKey).toBe(KEY)
    expect(own.customApiKeyResponses).toEqual({ approved: [KEY.slice(-20)], rejected: [] })
    for (const name of ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands', 'plugins', 'projects'])
      expect(lstatSync(join(dir, name)).isSymbolicLink()).toBe(true)
    expect(r.service.apiOf(accountId)).toEqual({ kind: 'anthropic', models: [{ id: 'm1', label: 'Model One' }] })
  })

  test('the list marks a connection and shows it logged in only while its key is present', async () => {
    const r = rig()
    const { accountId } = await r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY })
    const found = listAccounts({ scherffHome: r.scherffHome }).find((a) => a.id === accountId)
    expect(found).toEqual({ id: accountId, dir: join(r.scherffHome, 'accounts', accountId), isDefault: false, label: 'Work API', api: { kind: 'anthropic' } })
    const models = new ModelMonitor({ accounts: () => listAccounts({ scherffHome: r.scherffHome }), fetch })
    const restarted = new ConnectionService({ scherffHome: r.scherffHome, home: r.home, fetch, models })
    expect(restarted.apiOf(accountId)).toEqual({ kind: 'anthropic', models: [] })
    put(join(r.scherffHome, 'accounts', accountId, '.claude.json'), '{}')
    expect(listAccounts({ scherffHome: r.scherffHome }).find((a) => a.id === accountId)?.loggedIn).toBe(false)
  })

  test('a successful add reports itself once and a rejected one does not', async () => {
    let added = 0
    const good = rig(undefined, [], () => (added += 1))
    await good.service.add({ kind: 'anthropic', label: 'Work API', key: KEY })
    expect(added).toBe(1)
    const bad = rig(
      () => json({}, 401),
      [],
      () => (added += 1),
    )
    expect(await bad.service.add({ kind: 'anthropic', label: 'Work API', key: KEY }).catch(() => 'refused')).toBe('refused')
    expect(added).toBe(1)
  })

  test('a rejected key leaves nothing behind', async () => {
    const r = rig(() => json({}, 401))
    const before = r.config()
    expect((await failureOf(r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY }))).code).toBe('connection_key_rejected')
    expect(r.folders()).toEqual([])
    expect(r.config()).toBe(before)
  })

  test('a label already used by a label or an email is refused', async () => {
    const r = rig(undefined, [{ id: 'eeee0000', email: 'Me@Example.com' }])
    await r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY })
    const calls = r.calls.length
    for (const label of ['work api', 'WORK API', 'me@example.com']) {
      expect((await failureOf(r.service.add({ kind: 'anthropic', label, key: KEY }))).code).toBe('connection_name_taken')
    }
    expect(r.calls).toHaveLength(calls)
  })

  test('two adds with one label at the same time create one connection', async () => {
    const r = rig()
    const results = await Promise.allSettled([
      r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY }),
      r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY }),
    ])
    expect(results.map((x) => x.status)).toEqual(['fulfilled', 'rejected'])
    expect(r.folders()).toHaveLength(1)
    expect((JSON.parse(r.config()) as { accounts: unknown[] }).accounts).toHaveLength(1)
  })

  test('the folder is removed when registering fails', async () => {
    const r = rig()
    put(join(r.scherffHome, 'agent.json'), '{ broken')
    const rejected = await r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY }).then(
      () => false,
      () => true,
    )
    expect(rejected).toBe(true)
    expect(r.folders()).toEqual([])
  })
})

describe('connection account folder', () => {
  test('accountEnv of a connection removes an inherited key', () => {
    expect(accountEnv({ id: 'c1', dir: '/acc/c1', isDefault: false, api: { kind: 'anthropic' } })).toEqual({
      CLAUDE_CONFIG_DIR: '/acc/c1',
      ANTHROPIC_API_KEY: undefined,
    })
    expect(accountEnv({ id: 'a1', dir: '/acc/a1', isDefault: false })).toEqual({ CLAUDE_CONFIG_DIR: '/acc/a1' })
    expect(accountEnv({ id: 'default', isDefault: true })).toEqual({ CLAUDE_CONFIG_DIR: undefined })
  })

  test('writing a toolkit entry keeps primaryApiKey and mode 0600', async () => {
    const r = rig()
    const { accountId } = await r.service.add({ kind: 'anthropic', label: 'Work API', key: KEY })
    const dir = join(r.scherffHome, 'accounts', accountId)
    const roots = toolkitRoots()
    const fake = fakeClaude(roots.home)
    const writer = new ClaudeWriter({ ...roots.ctx, exec: fake.exec }, { id: accountId, dir, isDefault: false }, join(dir, '.claude.json'), dir)
    const results = await writer.apply([REMOTE], roots.manifest())
    expect(results.map((x) => x.state)).toEqual(['written'])
    const file = join(dir, '.claude.json')
    expect((JSON.parse(readFileSync(file, 'utf8')) as { primaryApiKey?: string }).primaryApiKey).toBe(KEY)
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
})
