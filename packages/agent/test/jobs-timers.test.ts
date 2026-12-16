import { describe, expect, test } from 'bun:test'
import { AgentTimers } from '../src/agent/timers'
import { TimerClock } from './support/timer-clock'

function host(clock: TimerClock, jobs: () => void, errors: unknown[] = []) {
  return {
    clock,
    usage: { refresh: () => undefined },
    pump: () => undefined,
    menus: () => Promise.resolve(),
    jobs: { tick: jobs, everyMs: 5000 },
    onError: (e: unknown) => {
      errors.push(e)
    },
  }
}

describe('AgentTimers jobs slot', () => {
  test('ticks the job watcher every interval until stopped', async () => {
    const clock = new TimerClock()
    let ticks = 0
    const timers = new AgentTimers(host(clock, () => (ticks += 1)))
    timers.start()
    await clock.advance(4999)
    expect(ticks).toBe(0)
    await clock.advance(1)
    expect(ticks).toBe(1)
    await clock.advance(10_000)
    expect(ticks).toBe(3)
    timers.stop()
    await clock.advance(20_000)
    expect(ticks).toBe(3)
  })

  test('a tick that throws is reported and the next one still runs', async () => {
    const clock = new TimerClock()
    const errors: unknown[] = []
    let ticks = 0
    const timers = new AgentTimers(
      host(
        clock,
        () => {
          ticks += 1
          throw new Error('boom')
        },
        errors,
      ),
    )
    timers.start()
    await clock.advance(10_000)
    expect(ticks).toBe(2)
    expect(errors).toHaveLength(2)
    timers.stop()
  })
})
