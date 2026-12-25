import { expect } from 'bun:test'
import { alarmsConfigSchema, limitsOf, newUlid } from '../../src/index'
import type { Alarm, AlarmRun, Store } from '../../src/index'
import { AlarmScheduler } from '../../src/alarms/scheduler'
import { manualClock } from '../input/support'
import type { ManualClock } from '../input/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const config = alarmsConfigSchema.parse({ timezone: 'UTC' })
const lateMs = config.lateAfterSeconds * 1000
const sweepMs = config.sweepSeconds * 1000

interface Rig {
  store: Store
  clock: ManualClock
  scheduler: AlarmScheduler
  claimed: AlarmRun[]
  missed: AlarmRun[]
  swept: number[]
  rejected: { alarm: Alarm; error: unknown }[]
  release: (() => void)[]
  failures: unknown[]
}

async function rig(env: StoreEnv, slow = false): Promise<Rig> {
  const store = await env.open()
  const clock = manualClock()
  const claimed: AlarmRun[] = []
  const missed: AlarmRun[] = []
  const swept: number[] = []
  const rejected: Rig['rejected'] = []
  const release: (() => void)[] = []
  const failures: unknown[] = []
  const scheduler = new AlarmScheduler({
    repo: store.alarms,
    clock,
    sweepMs,
    limits: () => Promise.resolve(limitsOf(config)),
    claimed: (run) => {
      claimed.push(run)
      return slow ? new Promise((resolve) => release.push(resolve)) : Promise.resolve()
    },
    missed: (run) => {
      missed.push(run)
      return Promise.resolve()
    },
    swept: () => {
      swept.push(clock.now())
      return Promise.resolve()
    },
    rejected: (alarm, error) => {
      rejected.push({ alarm, error })
      return Promise.resolve()
    },
    failure: (e) => failures.push(e),
  })
  return { store, clock, scheduler, claimed, missed, swept, rejected, release, failures }
}

async function claimedCount(r: Rig, count: number): Promise<void> {
  await until(() => {
    r.clock.advance(0)
    return r.claimed.length === count
  })
}

function alarmAt(now: number, over: Partial<Alarm>): Alarm {
  return {
    id: newUlid(now),
    title: 'check',
    status: 'active',
    target: { kind: 'session', machineId: 'laptop', cwd: '/work', provider: 'claude', accountId: 'acc' },
    prompt: 'run the checks',
    schedule: { kind: 'once', runAt: now },
    nextRunAt: now,
    notifyOnFire: true,
    createdBy: { kind: 'user' },
    createdVia: 'web',
    consecutiveFailures: 0,
    createdAt: now,
    updatedAt: now,
    ...over,
  }
}

const hourly = (now: number, next: number): Partial<Alarm> => ({
  schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' },
  nextRunAt: next,
})

function fixed(now: number): number {
  return Math.ceil(now / HOUR) * HOUR
}

eachStore('a due one-shot is claimed once and becomes done', async (env) => {
  const r = await rig(env)
  const now = r.clock.now()
  const alarm = alarmAt(now, { schedule: { kind: 'once', runAt: now }, nextRunAt: now })
  await r.store.alarms.insert(alarm)
  await r.scheduler.tick()
  const stored = await r.store.alarms.get(alarm.id)
  expect(stored?.status).toBe('done')
  expect(stored?.nextRunAt).toBeUndefined()
  expect(r.claimed).toHaveLength(1)
  expect(r.claimed[0]).toMatchObject({ alarmId: alarm.id, scheduledFor: now, skipped: 0, late: false, state: 'pending' })
  expect(r.missed).toHaveLength(0)
  await r.scheduler.tick()
  expect(await r.store.alarms.runs(alarm.id)).toHaveLength(1)
})

eachStore('a cron alarm moves to its next occurrence', async (env) => {
  const r = await rig(env)
  const first = fixed(r.clock.now())
  const alarm = alarmAt(first, hourly(first, first))
  await r.store.alarms.insert(alarm)
  r.clock.advance(first - r.clock.now() + 1000)
  await r.scheduler.tick()
  const stored = await r.store.alarms.get(alarm.id)
  expect(stored?.status).toBe('active')
  expect(stored?.nextRunAt).toBe(first + HOUR)
  expect(r.claimed).toHaveLength(1)
  expect(r.claimed[0]).toMatchObject({ scheduledFor: first, skipped: 0, late: false })
})

eachStore('two concurrent ticks claim once', async (env) => {
  const r = await rig(env)
  const now = r.clock.now()
  const alarm = alarmAt(now, {})
  await r.store.alarms.insert(alarm)
  await Promise.all([r.scheduler.tick(), r.scheduler.tick()])
  expect(await r.store.alarms.runs(alarm.id)).toHaveLength(1)
  expect(r.claimed).toHaveLength(1)
})

eachStore('24 missed hourly occurrences give one late run with skipped 23', async (env) => {
  const r = await rig(env)
  const first = fixed(r.clock.now())
  const alarm = alarmAt(first, hourly(first, first))
  await r.store.alarms.insert(alarm)
  r.clock.advance(first - r.clock.now() + 23 * HOUR + 2 * MINUTE)
  await r.scheduler.tick()
  const runs = await r.store.alarms.runs(alarm.id)
  expect(runs).toHaveLength(1)
  expect(runs[0]).toMatchObject({ scheduledFor: first + 23 * HOUR, skipped: 23, late: true, state: 'pending' })
  expect((await r.store.alarms.get(alarm.id))?.nextRunAt).toBe(first + 24 * HOUR)
  expect(r.claimed).toHaveLength(1)
  expect(r.missed).toHaveLength(0)
})

eachStore('a late one-shot becomes missed and is not passed on', async (env) => {
  const r = await rig(env)
  const due = r.clock.now()
  const alarm = alarmAt(due, { schedule: { kind: 'once', runAt: due }, nextRunAt: due })
  await r.store.alarms.insert(alarm)
  r.clock.advance(lateMs + 1)
  await r.scheduler.tick()
  const runs = await r.store.alarms.runs(alarm.id)
  expect(runs).toHaveLength(1)
  expect(runs[0]).toMatchObject({ state: 'missed', late: true, scheduledFor: due })
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('done')
  expect(r.claimed).toHaveLength(0)
  expect(r.missed).toHaveLength(1)
  expect(r.missed[0]?.id).toBe(runs[0]?.id)
})

eachStore('a one-shot within lateAfterSeconds is delivered on time', async (env) => {
  const r = await rig(env)
  const due = r.clock.now()
  const alarm = alarmAt(due, { schedule: { kind: 'once', runAt: due }, nextRunAt: due })
  await r.store.alarms.insert(alarm)
  r.clock.advance(lateMs)
  await r.scheduler.tick()
  const runs = await r.store.alarms.runs(alarm.id)
  expect(runs[0]).toMatchObject({ state: 'pending', late: false })
  expect(r.claimed).toHaveLength(1)
  expect(r.missed).toHaveLength(0)
})

eachStore('the timer fires at the earliest next run', async (env) => {
  const r = await rig(env)
  const now = r.clock.now()
  const due = now + 10 * MINUTE
  const alarm = alarmAt(now, { schedule: { kind: 'once', runAt: due }, nextRunAt: due })
  await r.store.alarms.insert(alarm)
  r.scheduler.start()
  await r.scheduler.settled()
  r.scheduler.rearm()
  await r.scheduler.settled()
  r.clock.advance(10 * MINUTE - 1)
  await r.scheduler.settled()
  expect(r.claimed).toHaveLength(0)
  r.clock.advance(1)
  await r.scheduler.settled()
  expect(r.claimed).toHaveLength(1)
  r.scheduler.stop()
})

eachStore('the sweep catches an alarm the timer missed', async (env) => {
  const r = await rig(env)
  r.scheduler.start()
  await r.scheduler.settled()
  const now = r.clock.now()
  const alarm = alarmAt(now, hourly(now, now + 1000))
  await r.store.alarms.insert(alarm)
  r.clock.advance(2000)
  await r.scheduler.settled()
  expect(r.claimed).toHaveLength(0)
  r.clock.advance(sweepMs)
  await r.scheduler.settled()
  expect(r.claimed).toHaveLength(1)
  expect(r.swept.length).toBeGreaterThan(0)
  r.scheduler.stop()
})

eachStore('stop clears both timers', async (env) => {
  const r = await rig(env)
  const now = r.clock.now()
  const due = now + 10 * MINUTE
  await r.store.alarms.insert(alarmAt(now, { schedule: { kind: 'once', runAt: due }, nextRunAt: due }))
  r.scheduler.start()
  await r.scheduler.settled()
  r.scheduler.stop()
  r.clock.advance(sweepMs * 3)
  await r.scheduler.settled()
  expect(r.claimed).toHaveLength(0)
  expect(r.swept).toHaveLength(0)
  expect(r.failures).toHaveLength(0)
})

eachStore('a slow delivery does not stop the timer from being re-armed', async (env) => {
  const r = await rig(env, true)
  const now = r.clock.now()
  const first = alarmAt(now, { schedule: { kind: 'once', runAt: now + 10_000 }, nextRunAt: now + 10_000 })
  const second = alarmAt(now, { prompt: 'second', schedule: { kind: 'once', runAt: now + 30_000 }, nextRunAt: now + 30_000 })
  await r.store.alarms.insert(first)
  await r.store.alarms.insert(second)
  r.scheduler.start()
  await new Promise((resolve) => setTimeout(resolve, 20))
  r.clock.advance(10_000)
  await claimedCount(r, 1)
  r.clock.advance(20_000)
  await claimedCount(r, 2)
  expect(r.claimed.every((run) => !run.late)).toBe(true)
  r.scheduler.stop()
  for (const done of r.release) done()
  await r.scheduler.settled()
})

eachStore('one bad alarm is reported and the rest of the scan continues', async (env) => {
  const r = await rig(env)
  const now = r.clock.now()
  const bad = alarmAt(now, { schedule: { kind: 'cron', cron: 'not a cron', timezone: 'UTC' }, nextRunAt: now - 2000, title: 'bad' })
  const good = alarmAt(now, { schedule: { kind: 'once', runAt: now }, nextRunAt: now, title: 'good' })
  await r.store.alarms.insert(bad)
  await r.store.alarms.insert(good)
  await r.scheduler.tick()
  expect(r.rejected.map((x) => x.alarm.id)).toEqual([bad.id])
  expect(r.claimed.map((run) => run.alarmId)).toEqual([good.id])
  expect(r.failures).toEqual([])
})

eachStore('an older arm result never replaces a newer timer', async (env) => {
  const r = await rig(env)
  const now = r.clock.now()
  const alarm = alarmAt(now, { schedule: { kind: 'once', runAt: now + 10_000 }, nextRunAt: now + 10_000 })
  await r.store.alarms.insert(alarm)
  const answers: ((at: number | undefined) => void)[] = []
  const original = r.store.alarms.earliest.bind(r.store.alarms)
  r.store.alarms.earliest = () => new Promise((resolve) => answers.push(resolve))
  r.scheduler.start()
  r.scheduler.rearm()
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(answers).toHaveLength(2)
  answers[1]?.(now + 10_000)
  await new Promise((resolve) => setTimeout(resolve, 10))
  answers[0]?.(now + 100_000)
  r.store.alarms.earliest = original
  await r.scheduler.settled()
  r.clock.advance(10_000)
  await r.scheduler.settled()
  expect(r.claimed).toHaveLength(1)
  r.scheduler.stop()
})
