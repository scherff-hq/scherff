import { describe, expect } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { newUlid } from '../../src/index'
import type { Alarm, AlarmClaim } from '../../src/index'
import { rig } from '../support/helpers'
import { eachStore } from '../support/stores'

const DAY = 24 * 60 * 60 * 1000

function alarmFixture(now: number, over: Partial<Alarm> = {}): Alarm {
  return {
    id: newUlid(now),
    title: 'a',
    status: 'active',
    target: { kind: 'session', machineId: 'm', cwd: '/w', provider: 'claude' },
    prompt: `p${newUlid(now)}`,
    schedule: { kind: 'cron', cron: '0 3 * * *', timezone: 'UTC' },
    nextRunAt: now + 1000,
    notifyOnFire: false,
    createdBy: { kind: 'user' },
    createdVia: 'web',
    consecutiveFailures: 0,
    createdAt: now,
    updatedAt: now,
    ...over,
  }
}

function bare(alarm: Alarm): Alarm {
  const copy = { ...alarm }
  delete copy.nextRunAt
  return copy
}

function claimFixture(alarm: Alarm, now: number, state: 'pending' | 'waiting', status: 'active' | 'done'): AlarmClaim {
  const due = alarm.nextRunAt ?? 0
  return {
    alarmId: alarm.id,
    due,
    next: status === 'done' ? undefined : due + 1000,
    status,
    now,
    run: { id: newUlid(now), scheduledFor: due, late: false, skipped: 0, state },
  }
}

async function seed(r: Awaited<ReturnType<typeof rig>>) {
  const c = await r.records.openConversation({ kind: 'session', title: 't', machineId: 'm', sessionId: 's', provider: 'claude' })
  const button = r.records.button({ type: 'settings.sync', on: true }, { text: 'x' })
  const m = await r.records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'old' }], actions: [[button]] })
  const file = await r.store.files.put(new Uint8Array([9]), 'f', 'text/plain')
  await r.store.refs('web').put('message', m.id, 'ext-m')
  await r.store.refs('web').put('action', button.id, 'ext-a')
  await r.store.refs('web').put('file', file.fileId, 'ext-f')
  return { c, m, button, file }
}

describe('sweep', () => {
  eachStore('drops rows, blobs and refs past their days and keeps the rest', async (env) => {
    const r = await rig(env, { messagesDays: 10, filesDays: 20, eventsDays: 5 })
    const old = await seed(r)
    env.clock.advance(15 * DAY)
    const fresh = await r.records.createMessage({ conversationId: old.c.id, author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'new' }] })
    await r.store.sweep(env.clock.now())
    expect((await r.store.messages.page(old.c.id)).map((m) => m.id)).toEqual([fresh.id])
    expect(await r.store.actions.get(old.button.id)).toBeUndefined()
    expect(await r.store.refs('web').external('message', old.m.id)).toBeUndefined()
    expect(await r.store.refs('web').external('action', old.button.id)).toBeUndefined()
    expect(await r.store.files.read(old.file.fileId)).toBeDefined()
    expect(await r.store.conversations.get(old.c.id)).toBeDefined()
    env.clock.advance(6 * DAY)
    await r.store.sweep(env.clock.now())
    expect(await r.store.files.read(old.file.fileId)).toBeUndefined()
    expect(existsSync(join(env.home, 'files', old.file.fileId))).toBe(false)
    expect(await r.store.refs('web').external('file', old.file.fileId)).toBeUndefined()
    expect(await r.store.messages.get(fresh.id)).toBeDefined()
  })

  eachStore('keeps everything when the days are null', async (env) => {
    const r = await rig(env, { messagesDays: null, filesDays: null, eventsDays: null })
    const old = await seed(r)
    env.clock.advance(1000 * DAY)
    await r.store.sweep(env.clock.now())
    expect(await r.store.messages.get(old.m.id)).toBeDefined()
    expect(await r.store.files.read(old.file.fileId)).toBeDefined()
    expect(await r.store.events.after(0, 100)).toHaveLength(2)
    expect(await r.store.events.floor()).toBe(0)
  })

  eachStore('removes the event prefix older than eventsDays and records the floor', async (env) => {
    const r = await rig(env, { eventsDays: 7 })
    await seed(r)
    env.clock.advance(8 * DAY)
    await r.records.openConversation({ kind: 'control', title: 'later' })
    await r.store.sweep(env.clock.now())
    const kept = await r.store.events.after(0, 100)
    expect(kept.map((e) => e.seq)).toEqual([3])
    expect(await r.store.events.floor()).toBe(2)
    expect(r.bus.oldestSeq()).toBe(3)
  })

  eachStore('finished runs older than runsDays are swept, waiting runs are kept', async (env) => {
    const store = await env.open({}, 10)
    const now = env.clock.now()
    const finished = alarmFixture(now)
    const idle = bare(alarmFixture(now, { status: 'cancelled' }))
    const busy = alarmFixture(now)
    for (const a of [finished, idle, busy]) await store.alarms.insert(a)
    await store.alarms.claim(claimFixture(finished, now, 'pending', 'done'))
    await store.alarms.moveRun((await store.alarms.latestRun(finished.id))?.id ?? '', ['pending'], { state: 'delivered' })
    await store.alarms.claim(claimFixture(busy, now, 'waiting', 'active'))
    env.clock.advance(5 * DAY)
    await store.sweep(env.clock.now())
    expect(await store.alarms.runs(finished.id)).toHaveLength(1)
    env.clock.advance(6 * DAY)
    await store.alarms.setStatus(finished.id, 'done', undefined, env.clock.now() - 11 * DAY)
    await store.sweep(env.clock.now())
    expect(await store.alarms.get(finished.id)).toBeUndefined()
    expect(await store.alarms.get(idle.id)).toBeUndefined()
    expect(await store.alarms.get(busy.id)).toBeDefined()
    expect(await store.alarms.runs(busy.id)).toHaveLength(1)
    expect((await store.alarms.latestRun(busy.id))?.state).toBe('waiting')
  })

  eachStore('a forever override keeps finished runs whatever the option says', async (env) => {
    const store = await env.open({}, 10)
    const now = env.clock.now()
    const alarm = alarmFixture(now)
    await store.alarms.insert(alarm)
    await store.alarms.claim(claimFixture(alarm, now, 'pending', 'active'))
    await store.alarms.moveRun((await store.alarms.latestRun(alarm.id))?.id ?? '', ['pending'], { state: 'delivered' })
    await store.alarms.setLimitOverrides({ runsDays: 'forever' })
    env.clock.advance(400 * DAY)
    await store.sweep(env.clock.now())
    expect(await store.alarms.runs(alarm.id)).toHaveLength(1)
  })

  eachStore('a stored runsDays override wins over the option', async (env) => {
    const store = await env.open({}, 100)
    const now = env.clock.now()
    const alarm = alarmFixture(now)
    await store.alarms.insert(alarm)
    await store.alarms.claim(claimFixture(alarm, now, 'pending', 'active'))
    await store.alarms.moveRun((await store.alarms.latestRun(alarm.id))?.id ?? '', ['pending'], { state: 'delivered' })
    env.clock.advance(5 * DAY)
    await store.sweep(env.clock.now())
    expect(await store.alarms.runs(alarm.id)).toHaveLength(1)
    await store.alarms.setLimitOverrides({ runsDays: 2 })
    await store.sweep(env.clock.now())
    expect(await store.alarms.runs(alarm.id)).toHaveLength(0)
  })

  eachStore('runsDays null keeps everything', async (env) => {
    const store = await env.open({}, null)
    const now = env.clock.now()
    const alarm = bare(alarmFixture(now, { status: 'cancelled' }))
    await store.alarms.insert(alarm)
    env.clock.advance(1000 * DAY)
    await store.sweep(env.clock.now())
    expect(await store.alarms.get(alarm.id)).toBeDefined()
  })
})
