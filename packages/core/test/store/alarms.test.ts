import { describe, expect, test } from 'bun:test'
import { newUlid } from '../../src/index'
import type { Alarm, AlarmClaim, AlarmRun, Store } from '../../src/index'
import { createMachineRegistry } from '../../src/index'
import { SQL } from 'bun'
import { alarmRepo } from '../../src/store/alarms'
import { openDb } from '../../src/store/db'
import { migrate } from '../../src/store/migrate'
import { rejection, rig } from '../support/helpers'
import { eachStore } from '../support/stores'

type Begin = (fn: (tx: SQL) => Promise<unknown>) => Promise<unknown>

function recorded(sql: SQL, seen: string[]): SQL {
  const wrap = (target: SQL): SQL =>
    new Proxy(target, {
      apply(t, thisArg, args: unknown[]) {
        const first = args[0]
        if (Array.isArray(first) && 'raw' in first) seen.push(first.join('?'))
        return Reflect.apply(t, thisArg, args) as unknown
      },
      get(t, key) {
        const value: unknown = Reflect.get(t, key)
        if (typeof value !== 'function') return value
        if (key === 'begin') return (fn: (tx: SQL) => Promise<unknown>) => (value as Begin).call(t, (tx: SQL) => fn(wrap(tx)))
        return (value as (...args: unknown[]) => unknown).bind(t)
      },
    })
  return wrap(sql)
}

const NOW = 1_700_000_000_000

function bare(alarm: Alarm): Alarm {
  const copy = { ...alarm }
  delete copy.nextRunAt
  return copy
}
const MINUTE = 60_000

function sessionAlarm(over: Partial<Alarm> = {}): Alarm {
  return {
    id: newUlid(NOW),
    title: 'nightly',
    status: 'active',
    target: { kind: 'session', machineId: 'laptop', cwd: '/work', provider: 'claude', accountId: 'acc', sessionName: 'nightly run' },
    prompt: `run the checks ${newUlid(NOW)}`,
    schedule: { kind: 'cron', cron: '0 3 * * *', timezone: 'Europe/Istanbul' },
    nextRunAt: NOW + MINUTE,
    notifyOnFire: true,
    createdBy: { kind: 'session', conversationId: newUlid(NOW) },
    createdVia: 'mcp',
    consecutiveFailures: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  }
}

async function conversationAlarm(
  store: Store,
  records: Awaited<ReturnType<typeof rig>>['records'],
  machineId: string,
  over: Partial<Alarm> = {},
): Promise<Alarm> {
  const c = await records.openConversation({ kind: 'session', title: 't', machineId, sessionId: newUlid(NOW), provider: 'claude' })
  const alarm: Alarm = {
    ...sessionAlarm(),
    target: { kind: 'conversation', conversationId: c.id },
    schedule: { kind: 'once', runAt: NOW + MINUTE, timezone: 'UTC' },
    createdBy: { kind: 'user' },
    createdVia: 'web',
    ...over,
  }
  await store.alarms.insert(alarm)
  return alarm
}

function claimOf(alarm: Alarm, over: Partial<AlarmClaim> = {}): AlarmClaim {
  const due = alarm.nextRunAt ?? 0
  return {
    alarmId: alarm.id,
    due,
    next: due + 60 * MINUTE,
    status: 'active',
    now: due + 1000,
    run: { id: newUlid(due), scheduledFor: due, late: false, skipped: 0, state: 'pending' },
    ...over,
  }
}

function claimed(run: AlarmRun | undefined): AlarmRun {
  if (run === undefined) throw new Error('expected a claimed run')
  return run
}

describe('alarm store', () => {
  eachStore('round trip keeps every field of a session-target cron alarm and a conversation-target once alarm', async (env) => {
    const { store, records } = await rig(env)
    const cron = sessionAlarm()
    await store.alarms.insert(cron)
    const once = await conversationAlarm(store, records, 'laptop', { createdAt: NOW + 5, updatedAt: NOW + 5 })
    expect(await store.alarms.get(cron.id)).toEqual(cron)
    expect(await store.alarms.get(once.id)).toEqual(once)
    expect((await store.alarms.list()).map((a) => a.id)).toEqual([cron.id, once.id])
    const minimal = bare(sessionAlarm({ target: { kind: 'session', machineId: 'laptop', cwd: '/w', provider: 'claude' }, status: 'paused' }))
    await store.alarms.insert(minimal)
    expect(await store.alarms.get(minimal.id)).toEqual(minimal)
    expect(await store.alarms.get(newUlid(NOW))).toBeUndefined()
  })

  eachStore('due returns active alarms at or before now ordered by next run', async (env) => {
    const { store } = await rig(env)
    const late = sessionAlarm({ nextRunAt: NOW + 20 })
    const early = sessionAlarm({ nextRunAt: NOW + 10 })
    const future = sessionAlarm({ nextRunAt: NOW + 500 })
    const paused = sessionAlarm({ nextRunAt: NOW + 5, status: 'paused' })
    for (const a of [late, early, future, paused]) await store.alarms.insert(a)
    expect((await store.alarms.due(NOW + 20)).map((a) => a.id)).toEqual([early.id, late.id])
    expect(await store.alarms.due(NOW)).toEqual([])
    expect(await store.alarms.earliest()).toBe(NOW + 10)
    expect(await store.alarms.setStatus(early.id, 'paused', undefined, NOW + 1)).toBe(true)
    expect(await store.alarms.earliest()).toBe(NOW + 20)
    expect(await store.alarms.setStatus(newUlid(NOW), 'paused', undefined, NOW)).toBe(false)
  })

  eachStore('claim inserts one run and moves next_run_at', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    const claim = claimOf(alarm)
    const run = claimed(await store.alarms.claim(claim))
    expect(run).toEqual({ id: claim.run.id, alarmId: alarm.id, scheduledFor: claim.due, firedAt: claim.now, state: 'pending', late: false, skipped: 0 })
    expect(await store.alarms.runs(alarm.id)).toEqual([run])
    expect(await store.alarms.latestRun(alarm.id)).toEqual(run)
    expect((await store.alarms.get(alarm.id))?.nextRunAt).toBe(claim.next)
    const last = claimOf({ ...alarm, nextRunAt: claim.next ?? 0 }, { next: undefined, status: 'done' })
    claimed(await store.alarms.claim(last))
    const after = await store.alarms.get(alarm.id)
    expect(after?.status).toBe('done')
    expect(after?.nextRunAt).toBeUndefined()
    expect((await store.alarms.latestRun(alarm.id))?.id).toBe(last.run.id)
  })

  eachStore('latestRuns gives the newest run of every alarm in one call', async (env) => {
    const { store } = await rig(env)
    const first = sessionAlarm({ id: newUlid(NOW), nextRunAt: NOW + MINUTE })
    const second = sessionAlarm({ id: newUlid(NOW + 1), nextRunAt: NOW + MINUTE })
    const idle = sessionAlarm({ id: newUlid(NOW + 2) })
    for (const alarm of [first, second, idle]) await store.alarms.insert(alarm)
    claimed(await store.alarms.claim(claimOf(first)))
    const newest = claimed(await store.alarms.claim(claimOf({ ...first, nextRunAt: NOW + 61 * MINUTE })))
    const other = claimed(await store.alarms.claim(claimOf(second)))
    const latest = await store.alarms.latestRuns()
    expect([...latest.keys()].sort()).toEqual([first.id, second.id].sort())
    expect(latest.get(first.id)).toEqual(newest)
    expect(latest.get(second.id)).toEqual(other)
  })

  eachStore('a second claim with the same due returns undefined', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    expect(await store.alarms.claim(claimOf(alarm))).toBeDefined()
    expect(await store.alarms.claim(claimOf(alarm))).toBeUndefined()
    const both = await Promise.all([store.alarms.claim(claimOf({ ...alarm, nextRunAt: alarm.nextRunAt ?? 0 })), store.alarms.claim(claimOf(alarm))])
    expect(both.filter((r) => r !== undefined)).toHaveLength(0)
    expect(await store.alarms.runs(alarm.id)).toHaveLength(1)
    const paused = sessionAlarm({ status: 'paused' })
    await store.alarms.insert(paused)
    expect(await store.alarms.claim(claimOf(paused))).toBeUndefined()
  })

  eachStore('unique alarm_id scheduled_for rejects a duplicate run', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    const first = claimOf(alarm, { next: alarm.nextRunAt })
    claimed(await store.alarms.claim(first))
    const duplicate = claimOf(alarm, { due: first.next ?? 0, next: undefined, run: { ...first.run, id: newUlid(NOW + 1) } })
    await store.alarms.setStatus(alarm.id, 'active', first.next, NOW)
    await rejection(store.alarms.claim(duplicate))
    expect(await store.alarms.runs(alarm.id)).toHaveLength(1)
  })

  eachStore('claim supersedes a waiting run and adds its skipped plus one', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    const first = claimOf(alarm, { run: { id: newUlid(NOW), scheduledFor: alarm.nextRunAt ?? 0, late: false, skipped: 2, state: 'waiting' } })
    claimed(await store.alarms.claim(first))
    const second = claimOf({ ...alarm, nextRunAt: first.next ?? 0 })
    const run = claimed(await store.alarms.claim(second))
    expect(run.skipped).toBe(3)
    const runs = await store.alarms.runs(alarm.id)
    expect(runs.map((r) => r.state)).toEqual(['superseded', 'pending'])
    const third = claimOf({ ...alarm, nextRunAt: second.next ?? 0 })
    expect(claimed(await store.alarms.claim(third)).skipped).toBe(0)
  })

  eachStore('moveRun only moves from the listed states', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    const run = claimed(await store.alarms.claim(claimOf(alarm)))
    expect(await store.alarms.moveRun(run.id, ['waiting'], { state: 'delivering' })).toBe(false)
    expect((await store.alarms.latestRun(alarm.id))?.state).toBe('pending')
    expect(await store.alarms.moveRun(run.id, ['pending', 'waiting'], { state: 'delivering', machineId: 'laptop' })).toBe(true)
    expect(
      await store.alarms.moveRun(run.id, ['delivering'], {
        state: 'failed',
        conversationId: newUlid(NOW),
        deliveredAt: NOW + 9,
        errorCode: 'alarm_target_gone',
        errorParams: { limit: 3 },
      }),
    ).toBe(true)
    const after = await store.alarms.latestRun(alarm.id)
    expect(after).toMatchObject({ state: 'failed', machineId: 'laptop', deliveredAt: NOW + 9, errorCode: 'alarm_target_gone', errorParams: { limit: 3 } })
    expect(await store.alarms.openRuns(['failed'])).toHaveLength(1)
    expect(await store.alarms.openRuns(['pending', 'waiting'])).toEqual([])
    expect(await store.alarms.openRuns([])).toEqual([])
  })

  eachStore('supersedeOpen, countLive, countLiveBy and keepsOpen', async (env) => {
    const { store, records } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    claimed(
      await store.alarms.claim(claimOf(alarm, { run: { id: newUlid(NOW), scheduledFor: alarm.nextRunAt ?? 0, late: false, skipped: 0, state: 'waiting' } })),
    )
    expect(await store.alarms.supersedeOpen(alarm.id)).toBe(1)
    expect(await store.alarms.supersedeOpen(alarm.id)).toBe(0)
    const owner = alarm.createdBy.kind === 'session' ? alarm.createdBy.conversationId : ''
    const conv = await conversationAlarm(store, records, 'laptop', { status: 'paused' })
    await store.alarms.insert(sessionAlarm({ status: 'cancelled' }))
    expect(await store.alarms.countLive()).toBe(2)
    expect(await store.alarms.countLiveBy([owner])).toBe(1)
    expect(await store.alarms.countLiveBy([])).toBe(0)
    const target = conv.target.kind === 'conversation' ? conv.target.conversationId : ''
    expect(await store.alarms.keepsOpen([target])).toBe(false)
    await store.alarms.setStatus(conv.id, 'active', NOW + 1, NOW)
    expect(await store.alarms.keepsOpen([target, owner])).toBe(true)
    expect(await store.alarms.keepsOpen([])).toBe(false)
  })

  eachStore('deleting an alarm removes its runs', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    claimed(await store.alarms.claim(claimOf(alarm)))
    expect(await store.alarms.remove(alarm.id)).toBe(true)
    expect(await store.alarms.remove(alarm.id)).toBe(false)
    expect(await store.alarms.openRuns(['pending'])).toEqual([])
    expect(await store.alarms.get(alarm.id)).toBeUndefined()
  })

  eachStore('setFailures stores the count', async (env) => {
    const { store } = await rig(env)
    const alarm = sessionAlarm()
    await store.alarms.insert(alarm)
    await store.alarms.setFailures(alarm.id, 4, NOW + 7)
    expect(await store.alarms.get(alarm.id)).toMatchObject({ consecutiveFailures: 4, updatedAt: NOW + 7 })
  })

  eachStore('cancelForMachine cancels both target kinds and fails their waiting runs with alarm_target_gone', async (env) => {
    const { store, records } = await rig(env)
    const session = sessionAlarm()
    const conv = await conversationAlarm(store, records, 'laptop')
    const other = sessionAlarm({ target: { kind: 'session', machineId: 'desktop', cwd: '/w', provider: 'claude' } })
    const done = bare(sessionAlarm({ status: 'done' }))
    for (const a of [session, other, done]) await store.alarms.insert(a)
    for (const a of [session, conv, other]) {
      claimed(await store.alarms.claim(claimOf(a, { run: { id: newUlid(NOW), scheduledFor: a.nextRunAt ?? 0, late: false, skipped: 0, state: 'waiting' } })))
    }
    expect(await store.alarms.cancelForMachine('laptop', NOW + 99)).toBe(2)
    for (const a of [session, conv]) {
      const after = await store.alarms.get(a.id)
      expect(after).toMatchObject({ status: 'cancelled', updatedAt: NOW + 99 })
      expect(after?.nextRunAt).toBeUndefined()
      expect(await store.alarms.latestRun(a.id)).toMatchObject({ state: 'failed', errorCode: 'alarm_target_gone' })
    }
    expect((await store.alarms.get(other.id))?.status).toBe('active')
    expect((await store.alarms.latestRun(other.id))?.state).toBe('waiting')
    expect((await store.alarms.get(done.id))?.status).toBe('done')
    expect(await store.alarms.cancelForMachine('laptop', NOW + 100)).toBe(0)
  })

  eachStore('cancelForMachine leaves one summary that is taken once', async (env) => {
    const { store } = await rig(env)
    for (const machineId of ['laptop', 'desktop']) {
      await store.alarms.insert(sessionAlarm({ id: newUlid(NOW), target: { kind: 'session', machineId, cwd: '/w', provider: 'claude' } }))
    }
    await store.alarms.insert(sessionAlarm({ id: newUlid(NOW + 1), target: { kind: 'session', machineId: 'laptop', cwd: '/w', provider: 'claude' } }))
    await store.alarms.cancelForMachine('laptop', NOW)
    await store.alarms.cancelForMachine('ghost', NOW)
    expect(await store.alarms.takeRevoked()).toEqual([{ machineId: 'laptop', count: 2 }])
    expect(await store.alarms.takeRevoked()).toEqual([])
  })

  eachStore("revoke through the machine registry cancels that machine's alarms", async (env) => {
    const { store } = await rig(env)
    const registry = createMachineRegistry({ store, clock: env.clock })
    const { id } = await registry.add('Laptop')
    const alarm = sessionAlarm({ target: { kind: 'session', machineId: id, cwd: '/w', provider: 'claude' } })
    await store.alarms.insert(alarm)
    expect(await registry.revoke(id)).toBe(true)
    expect(await store.alarms.get(alarm.id)).toMatchObject({ status: 'cancelled', updatedAt: env.clock.now() })
  })

  eachStore('limit overrides round trip, null removes a key, a corrupt row throws', async (env) => {
    const { store } = await rig(env)
    expect(await store.alarms.limitOverrides()).toEqual({})
    await store.alarms.setLimitOverrides({ maxActive: 7, runsDays: 3 })
    expect(await store.alarms.limitOverrides()).toEqual({ maxActive: 7, runsDays: 3 })
    await store.alarms.setLimitOverrides({ maxActive: 7, runsDays: null })
    expect(await store.alarms.limitOverrides()).toEqual({ maxActive: 7 })
    await store.alarms.setLimitOverrides({ maxActive: null })
    expect(await store.alarms.limitOverrides()).toEqual({})
    expect(await store.settings.get('alarms.limits')).toBeUndefined()
    await store.settings.set('alarms.limits', '{"bogus":1}')
    await rejection(store.alarms.limitOverrides())
    await store.settings.set('alarms.limits', 'not json')
    await rejection(store.alarms.limitOverrides())
  })

  test('run and claim statements type every parameter that meets a column explicitly', async () => {
    const db = await openDb('sqlite::memory:', '/nonexistent')
    await migrate(db)
    const seen: string[] = []
    const recording = recorded(db.sql, seen)
    const repo = alarmRepo({ ...db, sql: recording })
    const alarm = sessionAlarm()
    await repo.insert(alarm)
    const run = await repo.claim({
      alarmId: alarm.id,
      due: NOW + MINUTE,
      next: undefined,
      status: 'done',
      now: NOW + MINUTE,
      run: { id: newUlid(NOW), scheduledFor: NOW + MINUTE, late: false, skipped: 0, state: 'pending' },
    })
    await repo.due(NOW)
    await repo.moveRun(run?.id ?? '', ['pending'], { state: 'delivered', deliveredAt: NOW, conversationId: 'c', machineId: 'm', errorCode: 'alarm_failed' })
    const statements = seen.join('\n')
    expect(statements).not.toMatch(/coalesce\((?!cast\()/)
    expect(statements).toContain('coalesce(cast(? as bigint), delivered_at)')
    expect(statements).toContain('next_run_at <= cast(? as bigint)')
    expect(statements).toContain('next_run_at = cast(? as bigint)')
  })
})
