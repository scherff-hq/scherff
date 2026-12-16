import { expect, test } from 'bun:test'
import { createIdleClock, startPresence } from '../../src/shell/presence-loop'

function rig(initialAway = false) {
  const reports: boolean[] = []
  const idles: number[] = []
  const state = { away: initialAway, idle: 0, listener: undefined as (() => void) | undefined, unwatched: 0 }
  const timers: { run: () => void; ms: number; live: boolean }[] = []
  const stop = startPresence({
    report: (visible, idle) => {
      reports.push(visible)
      idles.push(idle)
      return Promise.resolve()
    },
    away: () => state.away,
    idle: () => state.idle,
    watch: (changed) => {
      state.listener = changed
      return () => {
        state.unwatched += 1
      }
    },
    schedule: (run, ms) => {
      const timer = { run, ms, live: true }
      timers.push(timer)
      return () => {
        timer.live = false
      }
    },
    refreshMs: 20_000,
  })
  return { reports, idles, state, timers, stop }
}

test('it reports visible at once and again on every refresh while the app is in front', () => {
  const { reports, timers } = rig()
  expect(reports).toEqual([true])
  expect(timers.map((timer) => timer.ms)).toEqual([20_000])
  timers[0]?.run()
  expect(reports).toEqual([true, true])
  expect(timers.filter((timer) => timer.live)).toHaveLength(1)
})

test('going away reports hidden and stops the refresh, coming back reports visible again', () => {
  const { reports, state, timers } = rig()
  state.away = true
  state.listener?.()
  expect(reports).toEqual([true, false])
  expect(timers.some((timer) => timer.live)).toBe(false)
  state.away = false
  state.listener?.()
  expect(reports).toEqual([true, false, true])
  expect(timers.filter((timer) => timer.live)).toHaveLength(1)
})

test('starting while away reports hidden and stopping reports hidden and releases the watcher', () => {
  const away = rig(true)
  expect(away.reports).toEqual([false])
  const front = rig()
  front.stop()
  expect(front.reports).toEqual([true, false])
  expect(front.state.unwatched).toBe(1)
  expect(front.timers.some((timer) => timer.live)).toBe(false)
})

test('a failing report never throws', async () => {
  const stop = startPresence({
    report: () => Promise.reject(new Error('offline')),
    away: () => false,
    idle: () => 0,
    watch: () => () => undefined,
    schedule: () => () => undefined,
  })
  await Bun.sleep(5)
  stop()
})

test('each report carries how long the user has been idle, and a hidden report carries none', () => {
  const { idles, state, timers } = rig()
  state.idle = 45
  timers[0]?.run()
  state.away = true
  state.listener?.()
  expect(idles).toEqual([0, 45, 0])
})

test('the idle clock counts seconds since the last input and tells when input ends a long idle spell', () => {
  const time = { now: 1_000_000 }
  const clock = createIdleClock(() => time.now)
  time.now += 10_000
  expect(clock.seconds()).toBe(10)
  expect(clock.touch()).toBe(false)
  expect(clock.seconds()).toBe(0)
  time.now += 31_000
  expect(clock.touch()).toBe(true)
  expect(clock.touch()).toBe(false)
})
