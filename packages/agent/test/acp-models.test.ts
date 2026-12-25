import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProviderAccount } from '@scherff/protocol'
import { parseModels } from '../src/acp/models'
import type { Exec } from '../src/index'
import { codexModels } from '../src/codex/account'
import { spawnChild } from '../src/acp/spawn'
import { KNOWN_PROVIDERS, realClock } from '../src/index'
import { fakeAcp, waitUntil } from './support/acp'
import { withAcp, type AcpRig } from './support/acp-agent'
import { cleanupDirs } from './support/sessions'

afterEach(cleanupDirs)

const MODES = { availableModes: [{ id: 'default', name: 'Default' }], currentModeId: 'default' }
const OFFERED = {
  availableModels: [
    { modelId: 'luna[low]', name: 'Luna (low)' },
    { modelId: 'luna[high]', name: 'Luna (high)' },
  ],
  currentModelId: 'luna[high]',
}
const NEW = { 'session/new': { result: { sessionId: 'fake-session-1', modes: MODES, models: OFFERED } } }
const LOAD = { 'session/load': { result: { modes: MODES, models: OFFERED } } }
const RESUMABLE = { provider: { resume: true } }

const stored = (rig: AcpRig, tag: string): string | undefined =>
  (JSON.parse(readFileSync(join(rig.run.home, 'state.json'), 'utf8')) as { acp: Record<string, { model?: string }> }).acp[tag]?.model

const reopen = async (rig: AcpRig, tag: string): Promise<void> => {
  await rig.command('close', { tag })
  expect(await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })).toMatchObject({ ok: true })
}

const listed = (rig: AcpRig): ProviderAccount[] => rig.conn.of('accounts').at(-1)?.providerAccounts ?? []

describe('the model of an ACP session', () => {
  test('a chosen model is set before the first prompt and is kept with the session', async () => {
    await withAcp({ methods: NEW }, RESUMABLE, async (rig) => {
      const tag = await rig.launch({ model: 'luna[low]' })
      expect(rig.fake.requests('session/set_model').map((r) => r.params)).toEqual([{ sessionId: 'fake-session-1', modelId: 'luna[low]' }])
      expect(rig.hooks('SessionStart').at(-1)?.session?.model).toBe('luna[low]')
      expect(stored(rig, tag)).toBe('luna[low]')
    })
  })

  test('without a choice the agent keeps its own default', async () => {
    await withAcp({ methods: NEW }, RESUMABLE, async (rig) => {
      const tag = await rig.launch()
      expect(rig.fake.requests('session/set_model')).toEqual([])
      expect(stored(rig, tag)).toBeUndefined()
    })
  })

  test('a refused model fails the launch', async () => {
    const refused = { 'session/set_model': { error: { code: -32602, message: 'no such model' } } }
    await withAcp({ methods: { ...NEW, ...refused } }, RESUMABLE, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini', model: 'luna[low]' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
    })
  })

  test('a reopened session gets its model again', async () => {
    await withAcp({ methods: { ...NEW, ...LOAD } }, RESUMABLE, async (rig) => {
      await reopen(rig, await rig.launch({ model: 'luna[low]' }))
      expect(rig.fake.requests('session/set_model').map((r) => (r.params as { modelId: string }).modelId)).toEqual(['luna[low]', 'luna[low]'])
    })
  })

  test('a session whose model is no longer offered still opens, on the default', async () => {
    const gone = { 'session/load': { result: { modes: MODES, models: { availableModels: [{ modelId: 'nova', name: 'Nova' }], currentModelId: 'nova' } } } }
    await withAcp({ methods: { ...NEW, ...gone } }, RESUMABLE, async (rig) => {
      const tag = await rig.launch({ model: 'luna[low]' })
      await reopen(rig, tag)
      expect(rig.fake.requests('session/set_model')).toHaveLength(1)
      expect(rig.hooks('SessionStart').at(-1)?.session?.model).toBe('nova')
      expect(stored(rig, tag)).toBeUndefined()
    })
  })

  test('setModel changes an open session and tells the hub', async () => {
    await withAcp({ methods: NEW }, RESUMABLE, async (rig) => {
      const tag = await rig.launch()
      expect(await rig.command('setModel', { tag, model: 'luna[low]' })).toMatchObject({ ok: true })
      expect(rig.fake.requests('session/set_model').at(-1)?.params).toEqual({ sessionId: 'fake-session-1', modelId: 'luna[low]' })
      await waitUntil(() => rig.bridges().at(-1)?.model === 'luna[low]')
      expect(stored(rig, tag)).toBe('luna[low]')
    })
  })

  test('setModel is refused while a turn runs and for an unknown session', async () => {
    await withAcp({ methods: { ...NEW, 'session/prompt': { hang: true } } }, RESUMABLE, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'hello' })
      expect(await rig.command('setModel', { tag, model: 'luna[low]' })).toMatchObject({ ok: false, error: { code: 'session_not_connected' } })
      expect(await rig.command('setModel', { tag: 'nope', model: 'luna[low]' })).toMatchObject({ ok: false, error: { code: 'session_not_connected' } })
      expect(rig.fake.requests('session/set_model')).toEqual([])
    })
  })
})

describe('the models an account offers', () => {
  const usage = { cmd: ['fake', 'usage'], format: 'codex' }
  const models = { cmd: ['fake', 'models'] }
  const execOf =
    (loggedIn: boolean, seen: string[] = []): Exec =>
    (cmd) => {
      seen.push(cmd.join(' '))
      if (cmd[1] === 'models') return Promise.resolve({ code: 0, out: 'Fetching available models...\nluna-low\tLuna (Low)\nluna-high\tLuna (High)\n' })
      return Promise.resolve({ code: 0, out: JSON.stringify(loggedIn ? { loggedIn, pools: [] } : { loggedIn }) })
    }

  test('model lines are read and everything else is skipped', () => {
    expect(parseModels('Fetching...\r\nluna[low]\tLuna (low)\r\nbad id\tBad\nplain\t\n')).toEqual([
      { id: 'luna[low]', label: 'Luna (low)' },
      { id: 'plain', label: '' },
    ])
  })

  test('a logged in account is announced with its models', async () => {
    await withAcp({}, { provider: { usage, models }, runtime: { acpUsageExec: execOf(true) } }, async (rig) => {
      await waitUntil(() => listed(rig)[0]?.models !== undefined)
      expect(listed(rig)[0]).toMatchObject({
        provider: 'gemini',
        models: [
          { id: 'luna-low', label: 'Luna (Low)' },
          { id: 'luna-high', label: 'Luna (High)' },
        ],
      })
    })
  })

  test('a logged out account is not asked for models', async () => {
    const seen: string[] = []
    await withAcp({}, { provider: { usage, models }, runtime: { acpUsageExec: execOf(false, seen) } }, async (rig) => {
      await waitUntil(() => listed(rig)[0]?.loggedIn === false)
      expect(seen).not.toContain('fake models')
    })
  })

  test('an opened session teaches the models of its account', async () => {
    await withAcp({ methods: NEW }, { provider: { usage }, runtime: { acpUsageExec: execOf(true) } }, async (rig) => {
      await rig.launch()
      await waitUntil(() => listed(rig)[0]?.models !== undefined)
      expect(listed(rig)[0]?.models).toEqual([
        { id: 'luna[low]', label: 'Luna (low)' },
        { id: 'luna[high]', label: 'Luna (high)' },
      ])
    })
  })

  test('Codex is asked through a session that never gets a prompt', async () => {
    const fake = fakeAcp({ methods: NEW })
    expect(await codexModels({ cmd: fake.cmd, version: '1', spawn: spawnChild, clock: realClock })).toEqual([
      { id: 'luna[low]', label: 'Luna (low)' },
      { id: 'luna[high]', label: 'Luna (high)' },
    ])
    expect(fake.requests('session/prompt')).toEqual([])
  })

  test('the built-in agents know how to list their models', () => {
    const cmdOf = (id: string): string[] | undefined => KNOWN_PROVIDERS.find((p) => p.id === id)?.define?.('/bin/it', undefined).models?.cmd
    expect(cmdOf('gemini')).toEqual(['/bin/it', 'models'])
    expect(cmdOf('codex')?.slice(-2)).toEqual(['models', '/bin/it'])
  })
})
