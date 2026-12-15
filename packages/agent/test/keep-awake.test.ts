import { describe, expect, test } from 'bun:test'
import type { SessionInfo } from '@scherff/protocol'
import { KeepAwake, caffeinate, hasLiveSession, type AwakeProcess } from '../src/index'

function fakeProcess() {
  let finish: () => void = () => undefined
  const exited = new Promise<unknown>((resolve) => {
    finish = () => {
      resolve(0)
    }
  })
  const proc = {
    killed: 0,
    exited,
    kill() {
      proc.killed++
      finish()
    },
    finish,
  }
  return proc
}

const session = (over: Partial<SessionInfo>): SessionInfo => ({
  tag: 't',
  provider: 'claude',
  cwd: '/x',
  status: 'idle',
  connected: true,
  lastSeen: 0,
  ...over,
})

describe('KeepAwake', () => {
  test('starts one process when switched on, ignores repeats and kills it when switched off', () => {
    const spawned: ReturnType<typeof fakeProcess>[] = []
    const awake = new KeepAwake(() => {
      const p = fakeProcess()
      spawned.push(p)
      return p
    })
    awake.set(true)
    awake.set(true)
    expect(spawned).toHaveLength(1)
    expect(awake.active).toBe(true)
    awake.set(false)
    awake.set(false)
    expect(spawned[0]?.killed).toBe(1)
    expect(awake.active).toBe(false)
  })

  test('forgets a process that exited on its own so the next switch on starts a new one', async () => {
    const spawned: ReturnType<typeof fakeProcess>[] = []
    const awake = new KeepAwake((): AwakeProcess => {
      const p = fakeProcess()
      spawned.push(p)
      return p
    })
    awake.set(true)
    spawned[0]?.finish()
    await Bun.sleep(0)
    expect(awake.active).toBe(false)
    awake.set(true)
    expect(spawned).toHaveLength(2)
  })

  test('hasLiveSession counts connected sessions that have not ended', () => {
    expect(hasLiveSession([])).toBe(false)
    expect(hasLiveSession([session({ connected: false }), session({ status: 'ended' })])).toBe(false)
    expect(hasLiveSession([session({ status: 'ended' }), session({ status: 'busy' })])).toBe(true)
  })
})

describe('caffeinate', () => {
  test('runs caffeinate bound to this process on macOS through the injected spawner', () => {
    const seen: string[][] = []
    const proc = fakeProcess()
    expect(
      caffeinate({
        platform: 'darwin',
        spawn: (cmd) => {
          seen.push(cmd)
          return proc
        },
      }),
    ).toBe(proc)
    expect(seen).toEqual([['caffeinate', '-i', '-w', String(process.pid)]])
  })

  test('refuses on other platforms without spawning anything', () => {
    let spawned = 0
    const spawn = () => {
      spawned++
      return fakeProcess()
    }
    expect(() => caffeinate({ platform: 'linux', spawn })).toThrow('macOS')
    expect(spawned).toBe(0)
  })
})
