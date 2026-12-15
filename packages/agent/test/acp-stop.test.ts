import { describe, expect, test } from 'bun:test'
import { AcpSessions } from '../src/acp/sessions'
import { spawnChild } from '../src/acp/spawn'
import { AcpStore } from '../src/acp/store'
import { AgentState } from '../src/index'
import { SessionTable } from '../src/sessions/session-table'
import { fakeAcp, pidAlive, trackSpawns, waitUntil } from './support/acp'
import { withAcp } from './support/acp-agent'
import { rejection } from './support/exec'
import { noop, shortDir } from './support/sessions'

describe('stopping while a provider is still opening', () => {
  test('a launch that is still in initialize loses its child when the agent stops', async () => {
    await withAcp({ methods: { initialize: { delayMs: 4000 } } }, {}, async (rig) => {
      rig.command('launch', { cwd: rig.cwd, provider: 'gemini' }).catch(noop)
      await waitUntil(() => rig.pids().length === 1)
      await rig.run.stop()
      expect(rig.pids().filter(pidAlive)).toEqual([])
    })
  })

  test('after stopAll a new open is refused and spawns nothing', async () => {
    const fake = fakeAcp({})
    const spawns = trackSpawns(spawnChild)
    const state = new AgentState(`${shortDir()}/state.json`)
    const clock = { now: () => 0, setTimeout, clearTimeout }
    const sessions = new AcpSessions({
      providers: [{ id: 'gemini', label: 'Gemini', cmd: fake.cmd, approvalMode: 'default', resume: false, initTimeoutMs: 30_000 }],
      acp: { flushMs: 1500, killMs: 400, drainMs: 250, maxLineLength: 8_388_608, openDeadlineMs: 45_000, keepDays: 60 },
      machine: 'Laptop',
      version: '0',
      table: new SessionTable({ state, projectsDir: shortDir() }),
      store: new AcpStore(state, clock, 60),
      clock,
      spawn: spawns.spawn,
      sink: { hook: noop, bridge: noop, mirror: noop, permission: noop },
      newId: () => 'tag',
      log: noop,
    })
    await sessions.stopAll()
    expect(await rejection(sessions.start('gemini', shortDir()))).toBe('provider_failed')
    expect(spawns.pids()).toEqual([])
  })
})
