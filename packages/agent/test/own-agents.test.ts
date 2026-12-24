import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ProviderInfo, ResultMessage } from '@scherff/protocol'
import { authRequired, fakeAcp, waitUntil } from './support/acp'
import { withAcp, type AcpRig } from './support/acp-agent'
import { cleanupDirs } from './support/sessions'

afterEach(cleanupDirs)

const SECRET = 'sk-very-secret-value'
const NO_DEFAULT = {
  methods: {
    'session/new': {
      result: {
        sessionId: 'own-1',
        modes: {
          currentModeId: 'agent',
          availableModes: [
            { id: 'read-only', name: 'Read only', description: 'Asks before changes' },
            { id: 'agent', name: 'Agent' },
          ],
        },
      },
    },
  },
}

const commandOf = (cmd: string[]): string => cmd.map((part) => `'${part}'`).join(' ')
const announced = (rig: AcpRig): ProviderInfo[] => rig.conn.of('accounts').at(-1)?.providers ?? []
const own = (rig: AcpRig) => rig.conn.of('accounts').at(-1)?.ownAgents ?? []
const fileOf = (rig: AcpRig): string => join(rig.run.home, 'own-agents.json')

const add = (rig: AcpRig, cmd: string[], over: object = {}): Promise<ResultMessage> =>
  rig.command('acpAdd', { label: 'My agent', command: commandOf(cmd), env: {}, ...over })

const addedId = async (rig: AcpRig, cmd: string[], over: object = {}): Promise<string> => {
  const result = await add(rig, cmd, over)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return (result.data as { provider: string }).provider
}

describe('adding an own ACP agent from the panel', () => {
  test('hello says the machine accepts own agents', async () => {
    await withAcp({}, {}, (rig) => {
      expect(rig.conn.of('hello')[0]?.ownAgents).toEqual([])
    })
  })

  test('an agent that offers the default mode can start a session at once', async () => {
    const mine = fakeAcp()
    await withAcp({}, {}, async (rig) => {
      const id = await addedId(rig, mine.cmd)
      expect(announced(rig).find((p) => p.id === id)).toMatchObject({ label: 'My agent', capabilities: { resume: true, accounts: false } })
      expect(own(rig)).toMatchObject([{ id, label: 'My agent', mode: 'default' }])
      await rig.launch({ provider: id })
      expect(mine.requests('session/new')).toHaveLength(2)
    })
  })

  test('without a default mode the agent waits until a mode is chosen, then sessions use it', async () => {
    const mine = fakeAcp(NO_DEFAULT)
    await withAcp({}, {}, async (rig) => {
      const id = await addedId(rig, mine.cmd)
      expect(own(rig)[0]?.mode).toBeUndefined()
      expect(own(rig)[0]?.modes.map((m) => m.id)).toEqual(['read-only', 'agent'])
      expect(announced(rig).some((p) => p.id === id)).toBe(false)
      expect(await rig.command('launch', { cwd: rig.cwd, provider: id })).toMatchObject({ ok: false, error: { code: 'provider_unknown' } })
      expect(await rig.command('acpMode', { provider: id, mode: 'other' })).toMatchObject({ ok: false, error: { code: 'acp_mode_unknown' } })
      expect(await rig.command('acpMode', { provider: id, mode: 'read-only' })).toMatchObject({ ok: true })
      await rig.launch({ provider: id })
      expect(mine.requests('session/set_mode').at(-1)?.params).toMatchObject({ modeId: 'read-only' })
    })
  })

  test('the yolo mode is not listed and cannot be chosen', async () => {
    await withAcp({}, {}, async (rig) => {
      const id = await addedId(rig, fakeAcp().cmd)
      expect(own(rig)[0]?.modes.map((m) => m.id)).toEqual(['default', 'autoEdit'])
      expect(await rig.command('acpMode', { provider: id, mode: 'yolo' })).toMatchObject({ ok: false, error: { code: 'acp_mode_unknown' } })
    })
  })

  test('an agent that reports no modes is refused and nothing is stored', async () => {
    await withAcp({}, {}, async (rig) => {
      const result = await add(rig, fakeAcp({ methods: { 'session/new': { result: { sessionId: 'x' } } } }).cmd)
      expect(result).toMatchObject({ ok: false, error: { code: 'acp_no_modes' } })
      expect(existsSync(fileOf(rig))).toBe(false)
    })
  })

  test('a login that is missing is named and nothing is stored', async () => {
    await withAcp({}, {}, async (rig) => {
      const result = await add(rig, fakeAcp({ methods: { 'session/new': authRequired } }).cmd)
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_auth' } })
      expect(existsSync(fileOf(rig))).toBe(false)
    })
  })

  test.each(['', '   ', 'foo | bar', 'foo > out', "foo 'open"])('the command %p is refused before anything runs', async (command) => {
    await withAcp({}, {}, async (rig) => {
      expect(await rig.command('acpAdd', { label: 'x', command, env: {} })).toMatchObject({ ok: false })
      expect(rig.pids()).toHaveLength(0)
    })
  })

  test('a program that is not on the machine is refused by name', async () => {
    await withAcp({}, {}, async (rig) => {
      const result = await rig.command('acpAdd', { label: 'x', command: 'no-such-agent-here --acp', env: {} })
      expect(result).toMatchObject({ ok: false, error: { code: 'acp_command_missing', params: { command: 'no-such-agent-here' } } })
    })
  })

  test('a taken name is refused', async () => {
    await withAcp({}, {}, async (rig) => {
      expect(await add(rig, fakeAcp().cmd, { label: 'gemini' })).toMatchObject({ ok: false, error: { code: 'acp_name_taken' } })
    })
  })
})

describe('secret values of an own agent', () => {
  test('are kept in a private file and never announced', async () => {
    await withAcp({}, {}, async (rig) => {
      await addedId(rig, fakeAcp().cmd, { env: { MY_KEY: SECRET } })
      expect(statSync(fileOf(rig)).mode & 0o777).toBe(0o600)
      expect(readFileSync(fileOf(rig), 'utf8')).toContain(SECRET)
      expect(JSON.stringify(rig.conn.of('accounts'))).not.toContain(SECRET)
    })
  })

  test('are masked when the agent prints them while failing', async () => {
    await withAcp({}, {}, async (rig) => {
      const broken = fakeAcp({ stderr: [`bad key ${SECRET}`], methods: { initialize: { exit: 1 } } })
      const result = await add(rig, broken.cmd, { env: { MY_KEY: SECRET } })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      expect(JSON.stringify(result)).not.toContain(SECRET)
    })
  })
})

describe('keeping and removing an own agent', () => {
  test('it is still there after the agent restarts', async () => {
    await withAcp({}, {}, async (rig) => {
      const id = await addedId(rig, fakeAcp().cmd)
      const again = await rig.restart()
      expect(again.conn.of('hello')[0]?.providers.some((p) => p.id === id)).toBe(true)
      expect(again.conn.of('hello')[0]?.ownAgents).toMatchObject([{ id }])
    })
  })

  test('it cannot be removed while a session is open, and is gone afterwards', async () => {
    await withAcp({}, {}, async (rig) => {
      const id = await addedId(rig, fakeAcp().cmd)
      const tag = await rig.launch({ provider: id })
      expect(await rig.command('acpRemove', { provider: id })).toMatchObject({ ok: false, error: { code: 'acp_in_use' } })
      await rig.command('close', { tag })
      await waitUntil(() => rig.bridges().some((s) => s.tag === tag && !s.connected))
      expect(await rig.command('acpRemove', { provider: id })).toMatchObject({ ok: true })
      expect(own(rig)).toEqual([])
      expect(announced(rig).some((p) => p.id === id)).toBe(false)
    })
  })

  test('a provider from agent.json cannot be removed or changed this way', async () => {
    await withAcp({}, {}, async (rig) => {
      expect(await rig.command('acpRemove', { provider: 'gemini' })).toMatchObject({ ok: false, error: { code: 'provider_unknown' } })
      expect(await rig.command('acpMode', { provider: 'gemini', mode: 'default' })).toMatchObject({ ok: false, error: { code: 'provider_unknown' } })
    })
  })
})
