import { describe, expect } from 'bun:test'
import { newUlid } from '../../src/index'
import type { Alarm } from '../../src/index'
import { rejection, rig } from '../support/helpers'
import { eachStore } from '../support/stores'

const NOW = 1_700_000_000_000

function alarmAt(over: Partial<Alarm> = {}): Alarm {
  return {
    id: newUlid(NOW),
    title: 'nightly',
    status: 'active',
    target: { kind: 'session', machineId: 'laptop', cwd: '/work', provider: 'claude' },
    prompt: 'run the checks',
    schedule: { kind: 'cron', cron: '0 3 * * *', timezone: 'UTC' },
    nextRunAt: NOW + 60_000,
    notifyOnFire: true,
    createdBy: { kind: 'user' },
    createdVia: 'web',
    consecutiveFailures: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  }
}

describe('alarm request keys', () => {
  eachStore('byRequestKey finds the alarm that was inserted with the key', async (env) => {
    const { store } = await rig(env)
    const alarm = alarmAt({ requestKey: 'mac:r1' })
    await store.alarms.insert(alarm)
    expect(await store.alarms.byRequestKey('mac:r1')).toEqual(alarm)
    expect(await store.alarms.byRequestKey('mac:r2')).toBeUndefined()
  })

  eachStore('a second alarm with the same request key is rejected by the database', async (env) => {
    const { store } = await rig(env)
    await store.alarms.insert(alarmAt({ requestKey: 'mac:r1' }))
    const other = alarmAt({ requestKey: 'mac:r1', prompt: 'something else' })
    await rejection(store.alarms.insert(other))
    expect(await store.alarms.get(other.id)).toBeUndefined()
  })

  eachStore('alarms without a request key never clash', async (env) => {
    const { store } = await rig(env)
    await store.alarms.insert(alarmAt({ prompt: 'a' }))
    await store.alarms.insert(alarmAt({ prompt: 'b' }))
    expect(await store.alarms.list()).toHaveLength(2)
  })
})

describe('alarm content keys', () => {
  eachStore('two live alarms with the same target, schedule and prompt are rejected by the database', async (env) => {
    const { store } = await rig(env)
    await store.alarms.insert(alarmAt())
    const twin = alarmAt({ title: 'other title', notifyOnFire: false })
    await rejection(store.alarms.insert(twin))
    expect(await store.alarms.get(twin.id)).toBeUndefined()
  })

  eachStore('a paused twin is rejected as well and a finished one is not', async (env) => {
    const { store } = await rig(env)
    await store.alarms.insert(alarmAt({ status: 'paused' }))
    await rejection(store.alarms.insert(alarmAt()))
    await store.alarms.insert(alarmAt({ status: 'cancelled' }))
    await store.alarms.insert(alarmAt({ status: 'done' }))
    expect(await store.alarms.list()).toHaveLength(3)
  })

  eachStore('a different prompt, folder, machine, cron or conversation is not a twin', async (env) => {
    const { store } = await rig(env)
    await store.alarms.insert(alarmAt())
    await store.alarms.insert(alarmAt({ prompt: 'other' }))
    await store.alarms.insert(alarmAt({ target: { kind: 'session', machineId: 'laptop', cwd: '/other', provider: 'claude' } }))
    await store.alarms.insert(alarmAt({ target: { kind: 'session', machineId: 'desk', cwd: '/work', provider: 'claude' } }))
    await store.alarms.insert(alarmAt({ schedule: { kind: 'cron', cron: '0 4 * * *', timezone: 'UTC' } }))
    await store.alarms.insert(alarmAt({ schedule: { kind: 'cron', cron: '0 3 * * *', timezone: 'Europe/Istanbul' } }))
    expect(await store.alarms.list()).toHaveLength(6)
  })

  eachStore('findDuplicate matches a once alarm within ten minutes and ignores finished alarms', async (env) => {
    const { store } = await rig(env)
    const once = (runAt: number, over: Partial<Alarm> = {}) => alarmAt({ schedule: { kind: 'once', runAt }, nextRunAt: runAt, ...over })
    const first = once(NOW + 600_000)
    await store.alarms.insert(first)
    expect((await store.alarms.findDuplicate(once(NOW + 1_100_000)))?.id).toBe(first.id)
    expect(await store.alarms.findDuplicate(once(NOW + 1_300_000))).toBeUndefined()
    await store.alarms.setStatus(first.id, 'cancelled', undefined, NOW)
    expect(await store.alarms.findDuplicate(once(NOW + 600_000))).toBeUndefined()
  })
})
