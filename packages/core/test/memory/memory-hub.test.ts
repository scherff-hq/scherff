import { expect } from 'bun:test'
import { MEMORY_DEFAULTS } from '@scherff/protocol'
import type { MemoryStatus } from '@scherff/protocol'
import { loadMemorySettings } from '../../src/memory/memory-store'
import { fakeHubRepo, controlRig } from '../control/support'
import type { ControlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'

const memoryMessages = (r: ControlRig, machineId: string): unknown[] =>
  (r.agents[machineId]?.received ?? []).filter((m) => (m as { type: string }).type === 'memorySettings')

const panel = async (r: ControlRig) => (await r.dashboards()).at(-1)?.state.memory

eachStore('an upgraded hub has no saved settings, prompts once and sends null', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { memory: true })
  await until(() => memoryMessages(r, 'mac').length === 1)
  expect(memoryMessages(r, 'mac')[0]).toEqual({ type: 'memorySettings', settings: null })
  await until(async () => (await panel(r)) !== undefined)
  expect(await panel(r)).toEqual({ saved: null, defaults: MEMORY_DEFAULTS, prompt: true, hubGit: true, hubCopy: false, hubRetired: false })
  expect(await r.act({ type: 'memory.later' })).toEqual({ ok: true })
  await until(async () => (await panel(r))?.prompt === false)
})

eachStore('saving settings stores them, creates the hub repo and sends them to every online machine', async (env) => {
  const repo = fakeHubRepo()
  const r = await controlRig(env, { hubRepo: repo })
  await r.up('mac', { memory: true })
  await r.up('srv', { memory: true })
  await until(() => memoryMessages(r, 'mac').length === 1 && memoryMessages(r, 'srv').length === 1)
  expect(await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })).toEqual({ ok: true })
  expect(repo.ensured).toBe(1)
  await until(() => memoryMessages(r, 'mac').length === 2 && memoryMessages(r, 'srv').length === 2)
  expect(memoryMessages(r, 'mac')[1]).toEqual({ type: 'memorySettings', settings: MEMORY_DEFAULTS })
  expect(memoryMessages(r, 'srv')[1]).toEqual({ type: 'memorySettings', settings: MEMORY_DEFAULTS })
  expect(await loadMemorySettings(r.store.settings)).toEqual(MEMORY_DEFAULTS)
  await until(async () => (await panel(r))?.saved !== null && (await panel(r))?.saved !== undefined)
  expect(await panel(r)).toMatchObject({ saved: MEMORY_DEFAULTS, prompt: false, hubCopy: true })
})

eachStore('a machine that connects after save receives the saved settings', async (env) => {
  const r = await controlRig(env)
  const custom = { ...MEMORY_DEFAULTS, rules: false }
  expect(await r.act({ type: 'memory.save', settings: custom })).toEqual({ ok: true })
  await r.up('mac', { memory: true })
  await until(() => memoryMessages(r, 'mac').length === 1)
  expect(memoryMessages(r, 'mac')[0]).toEqual({ type: 'memorySettings', settings: custom })
})

eachStore('an agent without memory support gets no memory message', async (env) => {
  const r = await controlRig(env)
  await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })
  await r.up('old')
  await r.flow.settled()
  expect(memoryMessages(r, 'old')).toEqual([])
  expect(r.links.supportsMemory('old')).toBe(false)
  expect(r.links.memorySettings('old', null)).toBe(false)
})

eachStore('keeping memory in Scherff is refused when the hub has no git', async (env) => {
  const r = await controlRig(env, { hubRepo: fakeHubRepo({ gitAvailable: false }) })
  expect(await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })).toEqual({ ok: false, code: 'memory_hub_git_missing' })
  expect(await loadMemorySettings(r.store.settings)).toBeNull()
})

eachStore('keeping memory in Scherff is refused after the hub copy was retired', async (env) => {
  await (await env.open()).settings.set('memory.hubRetired', '1')
  const repo = fakeHubRepo()
  const r = await controlRig(env, { hubRepo: repo })
  await r.control.memory.start()
  expect(repo.readOnly).toBe(true)
  expect(await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })).toEqual({ ok: false, code: 'memory_hub_retired' })
  const own = { ...MEMORY_DEFAULTS, source: { kind: 'git' as const, url: 'git@example.com:me/mem.git' } }
  expect(await r.act({ type: 'memory.save', settings: own })).toEqual({ ok: true })
  expect(repo.ensured).toBe(0)
})

eachStore('a machine memory status shows on its dashboard entry', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { memory: true })
  const status: MemoryStatus = {
    state: 'synced',
    folder: '/home/u/.claude',
    conflictPaths: [],
    secretPaths: [],
    missingShared: [],
    blockedPaths: [],
    blockers: [],
    skillBlockers: [],
  }
  r.agents.mac?.send({ type: 'memoryStatus', status })
  await until(async () => (await r.dashboards()).at(-1)?.state.machines[0]?.memory !== undefined)
  expect((await r.dashboards()).at(-1)?.state.machines[0]?.memory).toEqual(status)
})

eachStore('invalid stored json reads as unset', async (env) => {
  const store = await env.open()
  await store.settings.set('memory', '{')
  expect(await loadMemorySettings(store.settings)).toBeNull()
  await store.settings.set('memory', JSON.stringify({ rules: 'yes' }))
  expect(await loadMemorySettings(store.settings)).toBeNull()
})
