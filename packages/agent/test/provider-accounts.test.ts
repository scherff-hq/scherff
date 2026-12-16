import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProviderAccounts, providerConfigSchema, type Exec, type ExecOptions, type ProviderConfig } from '../src/index'
import { rejection } from './support/exec'
import { accountRoots } from './support/accounts'
import { cleanupDirs } from './support/sessions'

afterEach(cleanupDirs)

const usage = { cmd: ['agy', 'usage', '--json'], format: 'antigravity' as const }
const login = {
  cmd: ['agy', 'login'],
  env: {},
  urlPattern: 'https://\\S+',
  codePrompt: 'code:',
  successPattern: 'Logged in',
  failPattern: 'Error',
}

const provider = (id: string, over: object = {}): ProviderConfig => providerConfigSchema.parse({ id, label: id, cmd: ['x'], ...over })

const registry = (scherffHome: string, providers: ProviderConfig[], onChange: () => void = () => undefined): ProviderAccounts =>
  new ProviderAccounts({ home: scherffHome, providers, onChange, onError: () => undefined })

const readAccounts = (scherffHome: string): unknown => (JSON.parse(readFileSync(join(scherffHome, 'agent.json'), 'utf8')) as { accounts: unknown }).accounts

describe('provider accounts', () => {
  test('lists a default account for providers with login or usage only', () => {
    const { scherffHome } = accountRoots()
    const accounts = registry(scherffHome, [provider('gemini', { usage }), provider('other')])
    expect(accounts.list()).toEqual([{ provider: 'gemini', id: 'default', isDefault: true }])
  })

  test('a provider with only a login block is listed', () => {
    const { scherffHome } = accountRoots()
    expect(registry(scherffHome, [provider('gemini', { login })]).list()).toEqual([{ provider: 'gemini', id: 'default', isDefault: true }])
  })

  test('email from agent.json, login state from the probe, change fired once', () => {
    const { scherffHome } = accountRoots([{ id: 'default', provider: 'gemini', email: 'a@example.com' }])
    const changes: number[] = []
    const accounts = registry(scherffHome, [provider('gemini', { usage })], () => changes.push(1))
    accounts.setLoggedIn('gemini', 'default', true)
    accounts.setLoggedIn('gemini', 'default', true)
    expect(accounts.list()).toEqual([{ provider: 'gemini', id: 'default', isDefault: true, email: 'a@example.com', loggedIn: true }])
    expect(changes).toHaveLength(1)
  })

  test('saveEmail writes the default entry and keeps the Claude entries', () => {
    const { scherffHome } = accountRoots([{ id: 'a1b2c3d4', email: 'c@example.com' }])
    const changes: number[] = []
    const accounts = registry(scherffHome, [provider('gemini', { usage })], () => changes.push(1))
    accounts.saveEmail('gemini', 'default', 'b@example.com')
    accounts.saveEmail('gemini', 'default', 'b@example.com')
    expect(readAccounts(scherffHome)).toEqual([
      { id: 'a1b2c3d4', email: 'c@example.com' },
      { id: 'default', provider: 'gemini', email: 'b@example.com' },
    ])
    expect(accounts.list()).toEqual([{ provider: 'gemini', id: 'default', isDefault: true, email: 'b@example.com', loggedIn: true }])
    expect(changes).toHaveLength(1)
  })

  test('saveEmail replaces an earlier e-mail of the same provider account only', () => {
    const { scherffHome } = accountRoots([
      { id: 'default', provider: 'gemini', email: 'a@example.com' },
      { id: 'default', provider: 'other', email: 'c@example.com' },
    ])
    registry(scherffHome, [provider('gemini', { usage })]).saveEmail('gemini', 'default', 'b@example.com')
    expect(readAccounts(scherffHome)).toEqual([
      { id: 'default', provider: 'other', email: 'c@example.com' },
      { id: 'default', provider: 'gemini', email: 'b@example.com' },
    ])
  })
})

interface Call {
  cmd: string[]
  options: ExecOptions | undefined
}

const isolated = { isolation: 'home', private: ['.gemini'], shared: [], envFrom: { GH_TOKEN: ['gh', 'auth', 'token'] } }

const homeSnapshot = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).sort()

function isolatedSetup(
  accountsEntries: Parameters<typeof accountRoots>[0] = [],
  forget?: (id: string) => void,
  onError: (e: unknown) => void = () => undefined,
) {
  const { scherffHome, home } = accountRoots(accountsEntries)
  writeFileSync(join(home, '.gitconfig'), 'x')
  const securityCalls: Call[] = []
  const execCalls: Call[] = []
  const security: Exec = (cmd, options) => {
    securityCalls.push({ cmd, options })
    return Promise.resolve({ code: 0, out: '' })
  }
  const exec: Exec = (cmd, options) => {
    execCalls.push({ cmd, options })
    return Promise.resolve({ code: 0, out: 'tok-123\n' })
  }
  let next = 0
  const accounts = new ProviderAccounts({
    home: scherffHome,
    providers: [provider('gemini', { usage, accounts: isolated })],
    onChange: () => undefined,
    onError,
    userHome: home,
    security,
    exec,
    platform: 'darwin',
    ...(forget === undefined ? {} : { forget }),
    newId: () => ['aaaa0001', 'aaaa0002', 'aaaa0003'][next++] ?? 'aaaa00ff',
  })
  return { scherffHome, home, accounts, securityCalls, execCalls }
}

describe('isolated provider accounts', () => {
  test('create, register, duplicate and remove', async () => {
    const { scherffHome, home, accounts, securityCalls } = isolatedSetup()
    const before = homeSnapshot(home)
    const id = await accounts.create('gemini')
    expect(existsSync(join(scherffHome, 'accounts', id, 'home'))).toBe(true)
    expect(lstatSync(join(scherffHome, 'accounts', id, 'home', '.gemini')).isSymbolicLink()).toBe(false)
    expect(securityCalls.every((c) => c.options?.env?.HOME === join(scherffHome, 'accounts', id, 'home'))).toBe(true)
    expect(accounts.register('gemini', id, 'a@example.com')).toBe('saved')
    const second = await accounts.create('gemini')
    expect(accounts.register('gemini', second, 'A@example.com')).toBe('duplicate')
    await accounts.discard(second)
    expect(existsSync(join(scherffHome, 'accounts', second))).toBe(false)
    expect(accounts.list().map((a) => [a.id, a.email])).toEqual([
      ['default', undefined],
      [id, 'a@example.com'],
    ])
    expect(accounts.find(id)?.provider).toBe('gemini')
    expect(accounts.ids()).toEqual([id])
    expect(await accounts.remove(id)).toBe('removed')
    expect(existsSync(join(scherffHome, 'accounts', id))).toBe(false)
    expect(await accounts.remove(id)).toBe('missing')
    expect(homeSnapshot(home)).toEqual(before)
  })

  test('remove forgets the account everywhere and a missing one forgets nothing', async () => {
    const forgotten: string[] = []
    const { accounts } = isolatedSetup([], (id) => forgotten.push(id))
    const id = await accounts.create('gemini')
    accounts.register('gemini', id, 'a@example.com')
    expect(await accounts.remove(id)).toBe('removed')
    expect(await accounts.remove(id)).toBe('missing')
    expect(forgotten).toEqual([id])
  })

  test('saveEmail does not bring back an account that was removed and reports it', async () => {
    const errors: unknown[] = []
    const { scherffHome, accounts } = isolatedSetup([], undefined, (e) => errors.push(e))
    const id = await accounts.create('gemini')
    accounts.register('gemini', id, 'a@example.com')
    await accounts.remove(id)
    expect(accounts.saveEmail('gemini', id, 'b@example.com')).toBe('gone')
    expect(readAccounts(scherffHome)).toEqual([])
    expect(accounts.find(id)).toBeUndefined()
    expect(accounts.list().map((a) => a.id)).toEqual(['default'])
    expect(errors).toHaveLength(1)
  })

  test('saveEmail refuses an e-mail another account already has, case-insensitively, and keeps the old one', async () => {
    const errors: unknown[] = []
    const { scherffHome, accounts } = isolatedSetup([], undefined, (e) => errors.push(e))
    const first = await accounts.create('gemini')
    accounts.register('gemini', first, 'a@example.com')
    const second = await accounts.create('gemini')
    accounts.register('gemini', second, 'b@example.com')
    expect(accounts.saveEmail('gemini', second, 'A@example.com')).toBe('duplicate')
    expect(readAccounts(scherffHome)).toContainEqual({ id: second, provider: 'gemini', email: 'b@example.com' })
    expect(errors).toHaveLength(1)
    expect(accounts.saveEmail('gemini', second, 'c@example.com')).toBe('saved')
    expect(readAccounts(scherffHome)).toContainEqual({ id: second, provider: 'gemini', email: 'c@example.com' })
  })

  test('saveEmail still saves for a pending account and the default account', async () => {
    const { accounts } = isolatedSetup()
    const id = await accounts.create('gemini')
    expect(accounts.saveEmail('gemini', id, 'a@example.com')).toBe('saved')
    expect(accounts.saveEmail('gemini', 'default', 'b@example.com')).toBe('saved')
  })

  test('a failed keychain create leaves no folder', async () => {
    const { scherffHome, accounts } = isolatedSetup()
    const failing = new ProviderAccounts({
      home: scherffHome,
      providers: [provider('gemini', { usage, accounts: isolated })],
      onChange: () => undefined,
      onError: () => undefined,
      userHome: join(scherffHome, '..', 'home'),
      security: () => Promise.resolve({ code: 1, out: '' }),
      exec: () => Promise.resolve({ code: 0, out: 'v' }),
      platform: 'darwin',
      newId: () => 'bbbb0001',
    })
    expect(await rejection(failing.create('gemini'))).toContain('create-keychain')
    expect(existsSync(join(scherffHome, 'accounts', 'bbbb0001'))).toBe(false)
    expect(accounts.ids()).toEqual([])
  })

  test('the new id never collides with a Claude account', async () => {
    const { accounts } = isolatedSetup([{ id: 'aaaa0001', email: 'c@example.com' }])
    expect(await accounts.create('gemini')).toBe('aaaa0002')
  })

  test('env refuses unknown and foreign ids and gives HOME plus envFrom', async () => {
    const { scherffHome, accounts, securityCalls, execCalls } = isolatedSetup()
    const id = await accounts.create('gemini')
    accounts.register('gemini', id, 'a@example.com')
    securityCalls.length = 0
    expect(await rejection(accounts.env('gemini', 'ffffffff'))).toBe('unknown account ffffffff for provider gemini')
    expect(await rejection(accounts.env('other', id))).toBe(`unknown account ${id} for provider other`)
    expect(await accounts.env('gemini', 'default')).toEqual({})
    expect(await accounts.env('gemini', id)).toEqual({ HOME: join(scherffHome, 'accounts', id, 'home'), GH_TOKEN: 'tok-123' })
    expect(securityCalls.filter((c) => c.cmd[1] === 'unlock-keychain')).toHaveLength(1)
    expect(securityCalls).toHaveLength(1)
    expect(execCalls).toHaveLength(1)
  })

  test('a best effort GH_TOKEN is left out when gh fails while a strict envFrom still fails the session', async () => {
    const { scherffHome, home } = accountRoots()
    const exec: Exec = () => Promise.resolve({ code: 1, out: '' })
    const build = (accountsConfig: object) =>
      new ProviderAccounts({
        home: scherffHome,
        providers: [provider('gemini', { usage, accounts: { isolation: 'home', private: ['.gemini'], shared: [], ...accountsConfig } })],
        onChange: () => undefined,
        onError: () => undefined,
        userHome: home,
        security: () => Promise.resolve({ code: 0, out: '' }),
        exec,
        platform: 'linux',
      })
    const lenient = build({ envFromBestEffort: { GH_TOKEN: ['/usr/bin/gh', 'auth', 'token'] } })
    const id = await lenient.create('gemini')
    expect(await lenient.env('gemini', id)).toEqual({ HOME: join(scherffHome, 'accounts', id, 'home') })
    const strict = build({ envFrom: { GH_TOKEN: ['/usr/bin/gh', 'auth', 'token'] } })
    const strictId = await strict.create('gemini')
    expect(await rejection(strict.env('gemini', strictId))).toBe('envFrom GH_TOKEN failed')
  })

  test('a created account stays known and has an env until it is registered or discarded', async () => {
    const { scherffHome, accounts } = isolatedSetup()
    const id = await accounts.create('gemini')
    expect(accounts.ids()).toEqual([id])
    expect(await accounts.env('gemini', id)).toEqual({ HOME: join(scherffHome, 'accounts', id, 'home'), GH_TOKEN: 'tok-123' })
    expect(await rejection(accounts.env('other', id))).toBe(`unknown account ${id} for provider other`)
    expect(accounts.register('gemini', id, 'a@example.com')).toBe('saved')
    expect(accounts.ids()).toEqual([id])
    const second = await accounts.create('gemini')
    await accounts.discard(second)
    expect(accounts.ids()).toEqual([id])
    expect(await rejection(accounts.env('gemini', second))).toBe(`unknown account ${second} for provider gemini`)
  })

  test('a provider without an accounts block cannot create', async () => {
    const { scherffHome, home } = isolatedSetup()
    const plain = new ProviderAccounts({
      home: scherffHome,
      providers: [provider('gemini', { usage })],
      onChange: () => undefined,
      onError: () => undefined,
      userHome: home,
    })
    expect(await rejection(plain.create('gemini'))).toContain('no accounts block')
    mkdirSync(join(scherffHome, 'accounts'), { recursive: true })
  })
})
