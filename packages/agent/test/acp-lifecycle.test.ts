import { describe, expect, test } from 'bun:test'
import { authRequired, chunkUpdate, pidAlive, permissionRequest, waitUntil } from './support/acp'
import { withAcp, type AcpRig } from './support/acp-agent'

const gone = (rig: AcpRig) => waitUntil(() => rig.pids().every((pid) => !pidAlive(pid)))

const hung = { methods: { 'session/prompt': { hang: true, before: [chunkUpdate('working')] } } }
const asking = { methods: { 'session/prompt': { before: [permissionRequest()] } } }

describe('opening a session', () => {
  test('a new ACP session gets the scherff handoff server', async () => {
    await withAcp({}, { provider: { resume: true } }, async (rig) => {
      const tag = await rig.launch()
      const server = (
        rig.fake.requests('session/new')[0]?.params as {
          mcpServers: { name: string; command: string; args: string[]; env: { name: string; value: string }[] }[]
        }
      ).mcpServers[0]
      expect(server?.name).toBe('scherff')
      expect(server?.command).toBe(process.execPath)
      expect(server?.args.at(-1)).toMatch(/bin\/scherff-handoff\.ts$/)
      expect(server?.env).toContainEqual({ name: 'SCHERFF_TAG', value: tag })
      expect(server?.env.map((e) => e.name)).toContain('SCHERFF_DIR')
      await rig.command('close', { tag })
      await gone(rig)
      await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })
      await rig.untilHook('SessionStart', 2)
      const loaded = (rig.fake.requests('session/load')[0]?.params as { mcpServers: { name: string; env: { name: string; value: string }[] }[] }).mcpServers[0]
      expect(loaded?.name).toBe('scherff')
      expect(loaded?.env).toContainEqual({ name: 'SCHERFF_TAG', value: tag })
    })
  })

  test('hello declares the configured provider with its capabilities', async () => {
    await withAcp({}, {}, (rig) => {
      const hello = rig.conn.of('hello')[0]
      expect(hello?.providers.map((p) => p.id)).toEqual(['claude', 'gemini'])
      expect(hello?.providers[1]).toEqual({
        id: 'gemini',
        label: 'Gemini',
        capabilities: {
          accounts: false,
          usage: false,
          context: true,
          handoff: false,
          rollover: false,
          compact: false,
          terminal: false,
          activity: true,
          resume: false,
          pastSessions: false,
          subagents: false,
          login: false,
        },
      })
    })
  })

  test('rollover is declared for Claude and the provider only when the agent has a rollover config', async () => {
    await withAcp({}, {}, (rig) => {
      expect(rig.conn.of('hello')[0]?.providers.map((p) => p.capabilities.rollover)).toEqual([false, false])
    })
    await withAcp({}, { config: { rollover: { thresholdTokens: 1000, helloTimeoutMs: 1000 } } }, (rig) => {
      expect(rig.conn.of('hello')[0]?.providers.map((p) => p.capabilities.rollover)).toEqual([true, true])
    })
  })

  test('resume is declared only when the config says the agent can load sessions', async () => {
    await withAcp({}, { provider: { resume: true } }, (rig) => {
      expect(rig.conn.of('hello')[0]?.providers[1]?.capabilities.resume).toBe(true)
    })
  })

  test('a launch registers a process owned session with the provider, the default account and no pane or pid', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch({ name: 'work' })
      const start = rig.hooks('SessionStart')[0]
      expect(start?.hook).toMatchObject({ tag, session_id: 'fake-session-1', cwd: rig.cwd, source: 'startup', model: 'auto' })
      expect(start?.session).toMatchObject({ tag, provider: 'gemini', connected: true, status: 'idle', name: 'work' })
      expect(start?.session?.pane).toBeUndefined()
      expect(start?.session?.pid).toBeUndefined()
      expect(start?.session?.account).toBe('default')
      expect(rig.bridges().some((s) => s.tag === tag && s.connected)).toBe(true)
    })
  })

  test('the provider model is selected with set_model', async () => {
    await withAcp({}, { provider: { model: 'gemini-2.5-pro' } }, async (rig) => {
      await rig.launch()
      expect(rig.fake.requests('session/set_model')[0]?.params).toEqual({ sessionId: 'fake-session-1', modelId: 'gemini-2.5-pro' })
    })
  })

  test('the session starts in the configured approval mode and asks for every tool call', async () => {
    const modes = {
      sessionId: 'fake-session-1',
      modes: { availableModes: [{ id: 'default' }, { id: 'yolo' }], currentModeId: 'yolo' },
    }
    await withAcp({ methods: { 'session/new': { result: modes } } }, {}, async (rig) => {
      await rig.launch()
      expect(rig.fake.requests('session/set_mode')[0]?.params).toEqual({ sessionId: 'fake-session-1', modeId: 'default' })
    })
  })

  test('refuses to open when the approval mode is not offered', async () => {
    await withAcp({}, { provider: { approvalMode: 'plan' } }, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed', params: { provider: 'Gemini', machine: 'Laptop' } } })
      await gone(rig)
      expect(rig.hooks('SessionStart')).toHaveLength(0)
    })
  })

  test('refuses to open when the mode does not match after set_mode', async () => {
    const modes = { sessionId: 'fake-session-1', modes: { availableModes: [{ id: 'default' }, { id: 'yolo' }], currentModeId: 'yolo' } }
    const stays = {
      notify: { method: 'session/update', params: { sessionId: 'fake-session-1', update: { sessionUpdate: 'current_mode_update', currentModeId: 'yolo' } } },
    }
    const script = { methods: { 'session/new': { result: modes }, 'session/set_mode': { before: [stays] } } }
    await withAcp(script, {}, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      await gone(rig)
    })
  })

  test('not logged in answers provider_auth and leaves no process', async () => {
    await withAcp({ methods: { 'session/new': authRequired } }, {}, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_auth', params: { provider: 'Gemini', machine: 'Laptop', command: 'bun' } } })
      await gone(rig)
      expect(rig.bridges()).toHaveLength(0)
    })
  })

  test('a provider that never answers initialize fails after initTimeoutMs and is killed', async () => {
    await withAcp({ methods: { initialize: { delayMs: 5000 } } }, { provider: { initTimeoutMs: 200 } }, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      await gone(rig)
    })
  })

  test('the steps of one open share a deadline, so slow steps that each fit initTimeoutMs still fail the launch and kill the child', async () => {
    const created = { sessionId: 'slow-1', modes: { availableModes: [{ id: 'default' }], currentModeId: 'default' } }
    const script = { methods: { initialize: { delayMs: 300, result: { protocolVersion: 1 } }, 'session/new': { delayMs: 300, result: created } } }
    const config = { acp: { flushMs: 60_000, killMs: 400, openDeadlineMs: 500 } }
    await withAcp(script, { config }, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      expect(rig.bridges()).toHaveLength(0)
      await gone(rig)
    })
  })

  test('a provider that dies while opening fails the launch with its last stderr line', async () => {
    await withAcp({ stderr: ['fatal: no key'], exitAfterMessages: 1 }, {}, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      expect(JSON.stringify(result)).toContain('fatal: no key')
    })
  })

  test('maxSessions refuses the next launch with provider_limit until one closes', async () => {
    await withAcp({}, { provider: { maxSessions: 1 } }, async (rig) => {
      const tag = await rig.launch()
      const refused = await rig.command('launch', { cwd: rig.cwd, provider: 'gemini' })
      expect(refused).toMatchObject({ ok: false, error: { code: 'provider_limit', params: { provider: 'Gemini', machine: 'Laptop' } } })
      expect(rig.pids()).toHaveLength(1)
      await rig.command('close', { tag })
      await rig.launch()
      expect(rig.pids()).toHaveLength(2)
    })
  })

  test('an unknown provider is refused and nothing is spawned', async () => {
    await withAcp({}, {}, async (rig) => {
      const result = await rig.command('launch', { cwd: rig.cwd, provider: 'nope' })
      expect(result).toMatchObject({ ok: false, error: { code: 'provider_unknown' } })
      expect(rig.pids()).toHaveLength(0)
    })
  })
})

describe('ending a session', () => {
  const ended = async (rig: AcpRig, tag: string) => {
    await rig.untilHook('SessionEnd')
    await gone(rig)
    expect(rig.hooks('SessionEnd')[0]?.hook.tag).toBe(tag)
    expect(rig.bridges().at(-1)).toMatchObject({ tag, connected: false, status: 'ended' })
  }

  test('close during a turn sends session/cancel, then ends the process', async () => {
    await withAcp(hung, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.fake.requests('session/prompt').length === 1)
      expect(await rig.command('close', { tag })).toMatchObject({ ok: true, data: { closed: true } })
      expect(rig.fake.notifications('session/cancel')).toHaveLength(1)
      await ended(rig, tag)
      expect(rig.hooks('Stop')).toHaveLength(0)
    })
  })

  test('stop during a turn behaves like close', async () => {
    await withAcp(hung, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.fake.requests('session/prompt').length === 1)
      expect((await rig.command('stop', { tag })).ok).toBe(true)
      expect(rig.fake.notifications('session/cancel')).toHaveLength(1)
      await ended(rig, tag)
    })
  })

  test('an idle reap by stopIfDetached cancels the turn and ends the process', async () => {
    await withAcp(hung, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.fake.requests('session/prompt').length === 1)
      expect(await rig.command('isDetached', { tag })).toMatchObject({ ok: true, data: { detached: true } })
      expect(await rig.command('stopIfDetached', { tag })).toMatchObject({ ok: true, data: { stopped: true } })
      expect(rig.fake.notifications('session/cancel')).toHaveLength(1)
      await ended(rig, tag)
    })
  })

  test('close of an idle session sends no cancel and ends the process', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('close', { tag })
      expect(rig.fake.notifications('session/cancel')).toHaveLength(0)
      await ended(rig, tag)
    })
  })

  for (const name of ['close', 'stop'] as const) {
    test(`${name} answers an open permission cancelled`, async () => {
      await withAcp(asking, {}, async (rig) => {
        const tag = await rig.launch()
        await rig.command('inbound', { tag, text: 'go' })
        await waitUntil(() => rig.permissions().length === 1)
        await rig.command(name, { tag })
        await waitUntil(() => rig.fake.log().some((e) => e.kind === 'response'))
        expect(rig.fake.log().find((e) => e.kind === 'response')?.result).toEqual({ outcome: { outcome: 'cancelled' } })
        expect(rig.fake.notifications('session/cancel')).toHaveLength(1)
        await ended(rig, tag)
      })
    })
  }

  test('a process that ignores SIGTERM is killed after killMs', async () => {
    await withAcp({ ignoreSigterm: true }, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('close', { tag })
      await ended(rig, tag)
    })
  })

  test('a process that exits on its own ends the session with provider_exited and its last stderr line', async () => {
    await withAcp({ stderr: ['segfault soon'], methods: { 'session/prompt': { exit: 7 } } }, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('SessionEnd')
      const end = rig.hooks('SessionEnd')[0]
      expect(end?.hook).toMatchObject({ tag, reason: 'provider_exited', exit_code: 7, error: 'segfault soon' })
      expect(rig.bridges().at(-1)).toMatchObject({ tag, connected: false })
    })
  })

  test('a crash in the middle of a turn ends the session without a Stop', async () => {
    await withAcp({ exitAfterMessages: 3, exitCode: 9 }, {}, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await rig.untilHook('SessionEnd')
      expect(rig.hooks('SessionEnd')[0]?.hook).toMatchObject({ reason: 'provider_exited', exit_code: 9 })
      expect(rig.hooks('Stop')).toHaveLength(0)
      const again = await rig.command('inbound', { tag, text: 'again' })
      expect(again.ok).toBe(false)
    })
  })

  test('stopping the agent ends every child process', async () => {
    await withAcp({}, {}, async (rig) => {
      await rig.launch()
      await rig.launch()
      expect(rig.pids()).toHaveLength(2)
      await rig.run.stop()
      await gone(rig)
    })
  })

  test('live ACP sessions keep the machine awake', async () => {
    const calls: boolean[] = []
    const awake = () => {
      calls.push(true)
      return { kill: () => void calls.push(false), exited: new Promise<void>(() => undefined) }
    }
    await withAcp({}, { config: { keepAwake: true }, runtime: { platform: 'darwin', awake } }, async (rig) => {
      const tag = await rig.launch()
      expect(calls).toEqual([true])
      await rig.command('close', { tag })
      await waitUntil(() => calls.at(-1) === false)
    })
  })
})
