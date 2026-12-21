import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { UsageLimit } from '@scherff/protocol'
import { ProviderAccounts, providerConfigSchema, UsageBoard, type AcpUsageResult, type Account, type Exec, type Usage, type UsageEntry } from '../src/index'
import { ManualClock } from './support/core'
import { accountRoots } from './support/accounts'
import { cleanupDirs } from './support/sessions'

afterEach(cleanupDirs)

const geminiLimit: UsageLimit = { id: 'g', label: 'Gemini Models', window: 'weekly', utilization: 40 }
const gemini = providerConfigSchema.parse({ id: 'gemini', label: 'Gemini', cmd: ['x'], usage: { cmd: ['agy', 'usage', '--json'], format: 'antigravity' } })

interface Probes {
  claude?: () => Promise<Usage | undefined>
  acp?: () => Promise<AcpUsageResult>
}

function boardWith(probes: Probes) {
  const { scherffHome } = accountRoots()
  const providerAccounts = new ProviderAccounts({ home: scherffHome, providers: [gemini], onChange: () => undefined, onError: () => undefined })
  const changes: UsageEntry[][] = []
  const claudeAccounts: Account[] = [{ id: 'default', isDefault: true }]
  const board = new UsageBoard({
    ...(probes.claude === undefined ? {} : { claude: probes.claude }),
    claudeAccounts: () => claudeAccounts,
    providerAccounts,
    providers: [gemini],
    acpProbe: probes.acp ?? (() => Promise.resolve({ loggedIn: false })),
    clock: new ManualClock(),
    onChange: (entries) => changes.push(entries),
    onError: () => undefined,
  })
  return { board, providerAccounts, changes }
}

describe('usage board', () => {
  test('claude and gemini default usage stay apart', async () => {
    const { board } = boardWith({
      claude: () => Promise.resolve({ sevenDay: { utilization: 85 } }),
      acp: () => Promise.resolve({ loggedIn: true, usage: { limits: [geminiLimit] } }),
    })
    board.refresh(true)
    await board.settled()
    expect(board.entries()).toEqual([
      { accountId: 'default', usage: { sevenDay: { utilization: 85 } } },
      { provider: 'gemini', accountId: 'default', usage: { limits: [geminiLimit] } },
    ])
    expect(board.get('claude', 'default')?.sevenDay?.utilization).toBe(85)
    expect(board.get('gemini', 'default')?.limits).toEqual([geminiLimit])
  })

  test('a logged-out probe marks the account and sends no usage', async () => {
    const { board, providerAccounts } = boardWith({ acp: () => Promise.resolve({ loggedIn: false }) })
    board.refresh(true)
    await board.settled()
    expect(providerAccounts.list()[0]?.loggedIn).toBe(false)
    expect(board.entries()).toEqual([{ provider: 'gemini', accountId: 'default', missing: true }])
  })

  test('an account is flagged missing only after a probe finished without usage and not once usage arrives', async () => {
    const probe: { usage?: Usage } = {}
    const { board } = boardWith({ claude: () => Promise.resolve(probe.usage) })
    expect(board.entries()[0]).toEqual({ accountId: 'default' })
    board.refresh(true)
    await board.settled()
    expect(board.entries()[0]).toEqual({ accountId: 'default', missing: true })
    const usage = { sevenDay: { utilization: 5 } }
    probe.usage = usage
    board.refresh(true)
    await board.settled()
    expect(board.entries()[0]).toEqual({ accountId: 'default', usage })
  })

  test('a logged-in probe marks the account and reports a change once', async () => {
    const { board, providerAccounts, changes } = boardWith({ acp: () => Promise.resolve({ loggedIn: true, usage: { limits: [geminiLimit] } }) })
    board.refresh(true)
    board.refresh(true)
    await board.settled()
    expect(providerAccounts.list()[0]?.loggedIn).toBe(true)
    expect(changes).toHaveLength(1)
  })

  test('every account is probed with its own environment and a failed environment is a probe error', async () => {
    const isolated = providerConfigSchema.parse({
      id: 'gemini',
      label: 'Gemini',
      cmd: ['x'],
      usage: { cmd: ['agy', 'usage', '--json'], format: 'antigravity' },
      accounts: { isolation: 'home', private: ['.gemini'] },
    })
    const { scherffHome, home } = accountRoots([
      { id: 'a1b2c3d4', provider: 'gemini', email: 'a@example.com' },
      { id: 'b2c3d4e5', provider: 'gemini', email: 'b@example.com' },
    ])
    const idle: Exec = () => Promise.resolve({ code: 0, out: '' })
    const providerAccounts = new ProviderAccounts({
      home: scherffHome,
      providers: [isolated],
      onChange: () => undefined,
      onError: () => undefined,
      userHome: home,
      security: idle,
      exec: idle,
      platform: 'linux',
    })
    const seen: [string, string | undefined][] = []
    const errors: unknown[] = []
    const board = new UsageBoard({
      claudeAccounts: () => [],
      providerAccounts,
      providers: [isolated],
      acpProbe: (_provider, account, env) => {
        seen.push([account.id, env.HOME])
        return Promise.resolve({ loggedIn: true, usage: { limits: [geminiLimit] } })
      },
      clock: new ManualClock(),
      onChange: () => undefined,
      onError: (e) => errors.push(e),
    })
    board.refresh(true)
    await board.settled()
    expect(seen.sort()).toEqual([
      ['a1b2c3d4', join(scherffHome, 'accounts', 'a1b2c3d4', 'home')],
      ['b2c3d4e5', join(scherffHome, 'accounts', 'b2c3d4e5', 'home')],
      ['default', undefined],
    ])
    expect(errors).toEqual([])
  })

  test('an account whose environment cannot be built is not probed and reports the error', async () => {
    const isolated = providerConfigSchema.parse({
      id: 'gemini',
      label: 'Gemini',
      cmd: ['x'],
      usage: { cmd: ['agy', 'usage', '--json'], format: 'antigravity' },
      accounts: { isolation: 'home', private: ['.gemini'] },
    })
    const { scherffHome } = accountRoots([{ id: 'a1b2c3d4', provider: 'gemini', email: 'a@example.com' }])
    const providerAccounts = new ProviderAccounts({ home: scherffHome, providers: [isolated], onChange: () => undefined, onError: () => undefined })
    const probed: string[] = []
    const errors: unknown[] = []
    const board = new UsageBoard({
      claudeAccounts: () => [],
      providerAccounts,
      providers: [isolated],
      acpProbe: (_provider, account) => {
        probed.push(account.id)
        return Promise.resolve({ loggedIn: false })
      },
      clock: new ManualClock(),
      onChange: () => undefined,
      onError: (e) => errors.push(e),
    })
    board.refresh(true)
    await board.settled()
    expect(probed).toEqual(['default'])
    expect(errors).toHaveLength(1)
    expect(board.get('gemini', 'a1b2c3d4')).toBeUndefined()
  })

  test('the quota probe never runs for an API account', async () => {
    const { scherffHome } = accountRoots()
    const providerAccounts = new ProviderAccounts({ home: scherffHome, providers: [], onChange: () => undefined, onError: () => undefined })
    const accounts: Account[] = [
      { id: 'default', isDefault: true },
      { id: 'a1b2c3d4', isDefault: false, dir: '/acc/a1b2c3d4' },
      { id: 'c1', isDefault: false, dir: '/acc/c1', label: 'Work API', api: { kind: 'anthropic' } },
    ]
    const probed: string[] = []
    const board = new UsageBoard({
      claude: (account) => {
        probed.push(account.id)
        return Promise.resolve(undefined)
      },
      claudeAccounts: () => accounts,
      providerAccounts,
      providers: [],
      acpProbe: () => Promise.resolve({ loggedIn: false }),
      clock: new ManualClock(),
      onChange: () => undefined,
      onError: () => undefined,
    })
    board.refresh(true)
    await board.settled()
    board.refresh(true)
    await board.settled()
    expect(probed.sort()).toEqual(['a1b2c3d4', 'a1b2c3d4', 'default', 'default'])
    expect(board.entries().map((e) => e.accountId)).toEqual(['default', 'a1b2c3d4'])
    expect(board.get('claude', 'c1')).toBeUndefined()
  })
})
