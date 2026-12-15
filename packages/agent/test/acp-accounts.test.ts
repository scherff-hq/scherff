import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ResultMessage } from '@scherff/protocol'
import { spawnChild } from '../src/acp/spawn'
import type { SpawnChild, SpawnOptions } from '../src/acp/types'
import type { Exec } from '../src/index'
import { pidAlive, trackSpawns, waitUntil } from './support/acp'
import { withAcp, type AcpRig, type AcpRigOptions } from './support/acp-agent'

const ID = 'a1b2c3d4'
const OTHER = 'b2c3d4e5'
const isolated = { isolation: 'home', private: ['.gemini'] }

interface Rig {
  options: AcpRigOptions
  spawned: SpawnOptions[]
  pids: () => number[]
  securityCalls: string[][]
}

function rigOf(over: { platform?: NodeJS.Platform; failOn?: string; accounts?: boolean } = {}): Rig {
  const spawned: SpawnOptions[] = []
  const securityCalls: string[][] = []
  const tracked = trackSpawns(spawnChild)
  const spawn: SpawnChild = (cmd, options) => {
    spawned.push(options)
    return tracked.spawn(cmd, options)
  }
  const security: Exec = (cmd) => {
    securityCalls.push(cmd)
    return Promise.resolve({ code: cmd[1] === over.failOn ? 1 : 0, out: '' })
  }
  return {
    spawned,
    pids: tracked.pids,
    securityCalls,
    options: {
      rawConfig: true,
      provider: { resume: true, ...(over.accounts === false ? {} : { accounts: isolated }) },
      extraProviders: [{ id: 'qwen', label: 'Qwen', resume: true, accounts: isolated }],
      config: {
        accounts: [
          { id: ID, provider: 'gemini', email: 'a@example.com' },
          { id: OTHER, provider: 'qwen', email: 'b@example.com' },
        ],
      },
      runtime: { spawn, security, platform: over.platform ?? 'linux' },
    },
  }
}

const accountHomeOf = (rig: AcpRig, id: string): string => join(rig.run.home, 'accounts', id, 'home')

const stored = (rig: AcpRig, tag: string): { account?: string } | undefined =>
  (JSON.parse(readFileSync(join(rig.run.home, 'state.json'), 'utf8')) as { acp: Record<string, { account?: string }> }).acp[tag]

const failureOf = (result: ResultMessage): string => (result.ok ? 'ok' : result.error.code)

describe('acp sessions on extra accounts', () => {
  test('a session on an extra account runs with its HOME and records the account', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      const tag = await rig.launch({ accountId: ID })
      expect(spawned.at(-1)?.env?.HOME).toBe(accountHomeOf(rig, ID))
      expect(stored(rig, tag)?.account).toBe(ID)
      expect(rig.bridges().find((s) => s.tag === tag)?.account).toBe(ID)
    })
  })

  test('the default account spawns with the real environment and shows as default', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      const tag = await rig.launch()
      expect(spawned.at(-1)?.env).toBeUndefined()
      expect(stored(rig, tag)?.account).toBe('default')
      expect(rig.bridges().find((s) => s.tag === tag)?.account).toBe('default')
    })
  })

  test('refuses to start when the keychain unlock fails and spawns nothing', async () => {
    const { options, spawned } = rigOf({ platform: 'darwin', failOn: 'unlock-keychain' })
    await withAcp({}, options, async (rig) => {
      mkdirSync(join(rig.run.home, 'accounts', ID), { recursive: true })
      writeFileSync(join(rig.run.home, 'accounts', ID, 'keychain.pass'), 'pw')
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini', accountId: ID })
      expect(failureOf(result)).toBe('provider_failed')
      expect(spawned).toEqual([])
    })
  })

  test('an account of another provider or an unknown id is refused and nothing runs', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      expect(failureOf(await rig.command('launch', { cwd: rig.cwd, provider: 'gemini', accountId: OTHER }))).toBe('provider_failed')
      expect(failureOf(await rig.command('launch', { cwd: rig.cwd, provider: 'gemini', accountId: 'ffffffff' }))).toBe('provider_failed')
      expect(spawned).toEqual([])
    })
  })

  test('a provider without an accounts block refuses an extra account and spawns nothing', async () => {
    const { options, spawned } = rigOf({ accounts: false })
    await withAcp({}, options, async (rig) => {
      expect(failureOf(await rig.command('launch', { cwd: rig.cwd, provider: 'gemini', accountId: ID }))).toBe('provider_failed')
      expect(spawned).toEqual([])
      const tag = await rig.launch()
      await rig.command('close', { tag })
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1', accountId: ID })
      expect(failureOf(result)).toBe('resume_failed')
      expect(spawned).toHaveLength(1)
      expect(rig.conn.of('hello')[0]?.providers.find((p) => p.id === 'gemini')?.capabilities.accounts).toBe(false)
    })
  })

  test('the accounts capability follows the accounts block', async () => {
    const { options } = rigOf()
    await withAcp({}, options, (rig) => {
      expect(rig.conn.of('hello')[0]?.providers.find((p) => p.id === 'gemini')?.capabilities.accounts).toBe(true)
    })
  })

  test('resume on another account loads the same session id under that HOME', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      const tag = await rig.launch({ accountId: ID })
      expect((await rig.command('close', { tag })).ok).toBe(true)
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1', accountId: 'default' })
      expect(result.ok).toBe(true)
      expect(rig.fake.requests('session/load').at(-1)?.params).toMatchObject({ sessionId: 'fake-session-1' })
      expect(spawned.at(-1)?.env).toBeUndefined()
      expect(stored(rig, tag)?.account).toBe('default')
    })
  })

  test('a resume without an account keeps the stored one', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      const tag = await rig.launch({ accountId: ID })
      await rig.command('close', { tag })
      expect((await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })).ok).toBe(true)
      expect(spawned.at(-1)?.env?.HOME).toBe(accountHomeOf(rig, ID))
      expect(stored(rig, tag)?.account).toBe(ID)
    })
  })

  test('restore reopens a live session on its stored account', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      await rig.launch({ accountId: ID })
      const again = await rig.restart()
      await waitUntil(() => again.fake.requests('session/load').length === 1)
      expect(spawned).toHaveLength(2)
      expect(spawned.at(-1)?.env?.HOME).toBe(accountHomeOf(again, ID))
    })
  })

  test('the agent switchAccount stops an ACP session and resumes it on the new account', async () => {
    const { options, spawned } = rigOf()
    await withAcp({}, options, async (rig) => {
      const tag = await rig.launch()
      const result = await rig.command('switchAccount', { sessionId: 'fake-session-1', accountId: ID })
      expect(result.ok && result.data).toEqual({ outcome: 'switched' })
      expect(spawned.at(-1)?.env?.HOME).toBe(accountHomeOf(rig, ID))
      expect(stored(rig, tag)?.account).toBe(ID)
      expect(rig.fake.requests('session/load')).toHaveLength(1)
    })
  })

  test('the agent switchAccount on a provider without an accounts block refuses and starts nothing', async () => {
    const { options, spawned } = rigOf({ accounts: false })
    await withAcp({}, options, async (rig) => {
      await rig.launch()
      const before = spawned.length
      const result = await rig.command('switchAccount', { sessionId: 'fake-session-1', accountId: ID })
      expect(result.ok).toBe(false)
      expect(spawned).toHaveLength(before)
    })
  })

  test('the agent switchAccount on a provider that cannot resume fails and leaves the live session running', async () => {
    const { options, spawned, pids } = rigOf()
    await withAcp({}, { ...options, provider: { ...options.provider, resume: false } }, async (rig) => {
      const tag = await rig.launch()
      const result = await rig.command('switchAccount', { sessionId: 'fake-session-1', accountId: ID })
      expect(failureOf(result)).toBe('resume_failed')
      expect(spawned).toHaveLength(1)
      expect(pids().filter(pidAlive)).toHaveLength(1)
      expect(stored(rig, tag)?.account).toBe('default')
      expect((await rig.command('close', { tag })).ok).toBe(true)
    })
  })

  test('the agent switchAccount to an account whose envFrom fails leaves the live session running', async () => {
    const { options, spawned, pids } = rigOf()
    const failing: Exec = () => Promise.resolve({ code: 1, out: '' })
    const withEnvFrom = {
      ...options,
      provider: { ...options.provider, accounts: { ...isolated, envFrom: { GH_TOKEN: ['gh', 'auth', 'token'] } } },
      runtime: { ...options.runtime, exec: failing },
    }
    await withAcp({}, withEnvFrom, async (rig) => {
      const tag = await rig.launch()
      const result = await rig.command('switchAccount', { sessionId: 'fake-session-1', accountId: ID })
      expect(failureOf(result)).toBe('resume_failed')
      expect(spawned).toHaveLength(1)
      expect(pids().filter(pidAlive)).toHaveLength(1)
      expect(stored(rig, tag)?.account).toBe('default')
      expect((await rig.command('close', { tag })).ok).toBe(true)
    })
  })
})
