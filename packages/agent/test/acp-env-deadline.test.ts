import { afterAll, describe, expect, test } from 'bun:test'
import { AcpSessions } from '../src/acp/sessions'
import { spawnChild } from '../src/acp/spawn'
import { AcpStore } from '../src/acp/store'
import { AgentState } from '../src/index'
import { SessionTable } from '../src/sessions/session-table'
import { fakeAcp, trackSpawns, waitUntil, type FakeScript } from './support/acp'
import { cleanupDirs, noop, shortDir } from './support/sessions'
import { TimerClock } from './support/timer-clock'

afterAll(cleanupDirs)

const DEADLINE_MS = 45_000

const rig = (script: FakeScript, accountEnv: (clock: TimerClock) => Promise<Record<string, string>>) => {
  const fake = fakeAcp(script)
  const spawns = trackSpawns(spawnChild)
  const state = new AgentState(`${shortDir()}/state.json`)
  const clock = new TimerClock()
  const sessions = new AcpSessions({
    providers: [{ id: 'gemini', label: 'Gemini', cmd: fake.cmd, approvalMode: 'default', resume: false, initTimeoutMs: 30_000 }],
    acp: { flushMs: 1500, killMs: 400, drainMs: 250, maxLineLength: 8_388_608, openDeadlineMs: DEADLINE_MS, keepDays: 60 },
    machine: 'Laptop',
    version: '0',
    table: new SessionTable({ state, projectsDir: shortDir() }),
    store: new AcpStore(state, clock, 60),
    clock,
    spawn: spawns.spawn,
    sink: { hook: noop, bridge: noop, mirror: noop, permission: noop },
    accountEnv: () => accountEnv(clock),
    newId: () => 'tag',
    log: noop,
  })
  const outcome = { error: undefined as unknown, done: false }
  const start = () => {
    sessions.start('gemini', shortDir(), undefined, 'acct').then(
      () => {
        outcome.done = true
      },
      (e: unknown) => {
        outcome.error = e
        outcome.done = true
      },
    )
  }
  return { clock, spawns, outcome, start }
}

const after = (clock: TimerClock, ms: number, env: Record<string, string>) =>
  new Promise<Record<string, string>>((resolve) => {
    clock.setTimeout(() => {
      resolve(env)
    }, ms)
  })

describe('account env counts against the open deadline', () => {
  test('an env that never arrives fails the open at the deadline and spawns nothing', async () => {
    const r = rig({}, () => new Promise(() => undefined))
    r.start()
    await r.clock.advance(DEADLINE_MS - 1)
    expect(r.outcome.done).toBe(false)
    await r.clock.advance(1)
    expect(r.outcome.done).toBe(true)
    expect(r.outcome.error).toMatchObject({ code: 'provider_failed' })
    expect(r.outcome.error).toMatchObject({ detail: expect.stringContaining(String(DEADLINE_MS)) as unknown })
    expect(r.spawns.pids()).toEqual([])
  })

  test('the open gets only what the env left of the deadline', async () => {
    const r = rig({ methods: { initialize: { hang: true } } }, (clock) => after(clock, 30_000, { HOME: '/h' }))
    r.start()
    await r.clock.advance(30_000)
    await waitUntil(() => r.spawns.pids().length === 1)
    await r.clock.advance(DEADLINE_MS - 30_000 - 1)
    expect(r.outcome.done).toBe(false)
    await r.clock.advance(1)
    await waitUntil(() => r.outcome.done)
    expect(r.outcome.error).toMatchObject({ code: 'provider_failed' })
  })
})
