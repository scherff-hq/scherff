import { describe, expect } from 'bun:test'
import { alarmsConfigSchema } from '../../src/index'
import { applyLimitPatch, limitsSource } from '../../src/alarms/limits'
import { eachStore } from '../support/stores'

const config = alarmsConfigSchema.parse({})

describe('alarm limits', () => {
  eachStore('no overrides gives the hub.json values', async (env) => {
    const store = await env.open()
    const limits = await limitsSource(store.alarms, config)()
    expect(limits.maxActive).toBe(config.maxActive)
    expect(limits.maxActivePerSession).toBe(config.maxActivePerSession)
    expect(limits.runsDays).toBe(config.runsDays)
  })

  eachStore('an override is read on the next call without a restart', async (env) => {
    const store = await env.open()
    const source = limitsSource(store.alarms, config)
    const applied = await applyLimitPatch(store.alarms, config, { maxActive: config.maxActive + 5 })
    expect(applied).toMatchObject({ maxActive: config.maxActive + 5 })
    expect((await source()).maxActive).toBe(config.maxActive + 5)
  })

  eachStore('null removes the override and the hub.json value returns', async (env) => {
    const store = await env.open()
    const source = limitsSource(store.alarms, config)
    await applyLimitPatch(store.alarms, config, { maxActive: config.maxActive + 5, lateAfterSeconds: config.lateAfterSeconds + 1 })
    await applyLimitPatch(store.alarms, config, { maxActive: null })
    expect((await source()).maxActive).toBe(config.maxActive)
    expect((await source()).lateAfterSeconds).toBe(config.lateAfterSeconds + 1)
    expect(await store.alarms.limitOverrides()).toEqual({ lateAfterSeconds: config.lateAfterSeconds + 1 })
  })

  eachStore('invalid override is refused and nothing is stored', async (env) => {
    const store = await env.open()
    await applyLimitPatch(store.alarms, config, { lateAfterSeconds: config.lateAfterSeconds + 1 })
    const before = await store.alarms.limitOverrides()
    const result = await applyLimitPatch(store.alarms, config, { maxActivePerSession: config.maxActive + 400 })
    expect(result).toEqual({ ok: false, code: 'alarm_bad_limits', params: { field: 'maxActivePerSession' } })
    expect(await store.alarms.limitOverrides()).toEqual(before)
  })

  eachStore('zero, negative and fractional values are refused', async (env) => {
    const store = await env.open()
    for (const value of [0, -3, 1.5]) {
      const result = await applyLimitPatch(store.alarms, config, { minIntervalMinutes: value })
      expect(result).toEqual({ ok: false, code: 'alarm_bad_limits', params: { field: 'minIntervalMinutes' } })
    }
    expect(await store.alarms.limitOverrides()).toEqual({})
  })

  eachStore('forever keeps the run history and null brings the hub.json value back', async (env) => {
    const store = await env.open()
    const source = limitsSource(store.alarms, config)
    const applied = await applyLimitPatch(store.alarms, config, { runsDays: 'forever' })
    expect(applied).toMatchObject({ runsDays: null })
    expect((await source()).runsDays).toBeNull()
    expect(await store.alarms.limitOverrides()).toEqual({ runsDays: 'forever' })
    await applyLimitPatch(store.alarms, config, { runsDays: null })
    expect((await source()).runsDays).toBe(config.runsDays)
  })
})
