import { describe, expect, test } from 'bun:test'
import { USAGE_FAIL_TTL_MS, USAGE_TTL_MS, UsageMonitor, usageKey, type Account, type Usage } from '../src/index'
import { fakeClock } from './support/sessions'

const DEFAULT: Account = { id: 'default', isDefault: true }
const OTHER: Account = { id: 'a1b2c3d4', isDefault: false, dir: '/tmp/acc/a1b2c3d4' }
const ok: Usage = { fiveHour: { utilization: 1, resetsAt: '2026-10-29T02:00:00Z' }, sevenDay: { utilization: 2, resetsAt: '2026-10-31T09:00:00Z' } }

function monitor(probe: (a: Account) => Promise<Usage | undefined>) {
  const clock = fakeClock()
  let changes = 0
  const m = new UsageMonitor({ probe, clock, onChange: () => changes++ })
  const advance = (ms: number) => {
    clock.set(clock.now() + ms)
  }
  return { m, advance, changes: () => changes }
}

describe('UsageMonitor', () => {
  test('knows nothing until the first probe lands', async () => {
    const { m, changes } = monitor(() => Promise.resolve(ok))
    expect(m.probed('default')).toBe(false)
    m.refresh([DEFAULT])
    await m.settled()
    expect(changes()).toBe(1)
    expect(m.probed('default')).toBe(true)
    expect(m.get('default')).toEqual(ok)
  })

  test('missing is true only after a probe finished without usage', async () => {
    const probe: { value?: Usage } = {}
    const { m } = monitor(() => Promise.resolve(probe.value))
    expect(m.missing('default')).toBe(false)
    m.refresh([DEFAULT])
    await m.settled()
    expect(m.missing('default')).toBe(true)
    probe.value = ok
    m.refresh([DEFAULT], true)
    await m.settled()
    expect(m.missing('default')).toBe(false)
  })

  test('notifies only when the usage visibly changes; force bypasses the cache', async () => {
    let value: Usage = ok
    const calls: string[] = []
    const { m, changes } = monitor((a) => {
      calls.push(a.id)
      return Promise.resolve(value)
    })
    m.refresh([DEFAULT])
    await m.settled()
    m.refresh([DEFAULT], true)
    await m.settled()
    expect(calls).toHaveLength(2)
    expect(changes()).toBe(1)
    value = { ...ok, fiveHour: { utilization: 1.2, resetsAt: '2026-10-29T02:00:00.500Z' } }
    m.refresh([DEFAULT], true)
    await m.settled()
    expect(changes()).toBe(1)
    value = { ...ok, fiveHour: { utilization: 30, resetsAt: '2026-10-29T02:00:00Z' } }
    m.refresh([DEFAULT], true)
    await m.settled()
    expect(changes()).toBe(2)
  })

  test('caches for five minutes per account and forgets accounts that disappeared', async () => {
    const calls: string[] = []
    const { m, advance } = monitor((a) => {
      calls.push(a.id)
      return Promise.resolve(ok)
    })
    m.refresh([DEFAULT, OTHER])
    await m.settled()
    advance(USAGE_TTL_MS - 1)
    m.refresh([DEFAULT, OTHER])
    await m.settled()
    expect(calls).toEqual(['default', 'a1b2c3d4'])
    advance(1)
    m.refresh([DEFAULT])
    await m.settled()
    expect(calls).toEqual(['default', 'a1b2c3d4', 'default'])
    expect(m.probed('a1b2c3d4')).toBe(false)
  })

  test('one probe in flight per account, different accounts in parallel', async () => {
    const pending = new Map<string, (u: Usage | undefined) => void>()
    const calls: string[] = []
    const { m } = monitor((a) => {
      calls.push(a.id)
      return new Promise((resolve) => pending.set(a.id, resolve))
    })
    m.refresh([DEFAULT, OTHER])
    m.refresh([DEFAULT, OTHER])
    expect(calls).toEqual(['default', 'a1b2c3d4'])
    pending.get('default')?.(ok)
    pending.get('a1b2c3d4')?.(ok)
    await m.settled()
  })

  test('a failure is remembered as unavailable and retried after one minute', async () => {
    let n = 0
    const errors: unknown[] = []
    const clock = fakeClock()
    const m = new UsageMonitor({
      probe: () => {
        n++
        if (n === 1) return Promise.resolve(undefined)
        if (n === 2) return Promise.reject(new Error('spawn failed'))
        return Promise.resolve(ok)
      },
      clock,
      onError: (e) => errors.push(e),
    })
    const advance = (ms: number) => {
      clock.set(clock.now() + ms)
    }
    m.refresh([OTHER])
    await m.settled()
    expect(m.probed('a1b2c3d4')).toBe(true)
    expect(m.get('a1b2c3d4')).toBeUndefined()
    advance(USAGE_FAIL_TTL_MS - 1)
    m.refresh([OTHER])
    await m.settled()
    expect(n).toBe(1)
    advance(1)
    m.refresh([OTHER])
    await m.settled()
    expect(n).toBe(2)
    expect(errors).toHaveLength(1)
    expect(m.get('a1b2c3d4')).toBeUndefined()
    advance(USAGE_FAIL_TTL_MS)
    m.refresh([OTHER])
    await m.settled()
    expect(m.get('a1b2c3d4')?.fiveHour?.utilization).toBe(1)
  })

  test('an onChange that throws is reported and does not break the monitor', async () => {
    const errors: unknown[] = []
    const m = new UsageMonitor({
      probe: () => Promise.resolve(ok),
      clock: fakeClock(),
      onChange: () => {
        throw new Error('listener')
      },
      onError: (e) => errors.push(e),
    })
    m.refresh([DEFAULT])
    await m.settled()
    expect(errors).toHaveLength(1)
    expect(m.get('default')).toEqual(ok)
  })
})

describe('usageKey', () => {
  test('a changed limit or plan counts as a change', () => {
    const base: Usage = { sevenDay: { utilization: 85 }, limits: [{ id: 'm', label: 'Fable', window: 'weekly', utilization: 2 }] }
    expect(usageKey(base)).not.toBe(usageKey({ ...base, limits: [{ id: 'm', label: 'Fable', window: 'weekly', utilization: 3 }] }))
    expect(usageKey(base)).not.toBe(usageKey({ ...base, plan: 'max' }))
    expect(usageKey(base)).toBe(usageKey(structuredClone(base)))
  })
})
