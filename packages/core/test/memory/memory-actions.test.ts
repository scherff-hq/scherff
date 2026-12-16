import { expect } from 'bun:test'
import { AgentCommandError, MEMORY_DEFAULTS } from '@scherff/protocol'
import type { MemorySettings, MemoryStatus } from '@scherff/protocol'
import { loadMemorySettings } from '../../src/memory/memory-store'
import { fakeHubRepo, controlRig } from '../control/support'
import type { ControlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'

const synced: MemoryStatus = {
  state: 'synced',
  folder: '/home/u/.claude',
  conflictPaths: [],
  secretPaths: [],
  missingShared: [],
  blockedPaths: [],
  blockers: [],
  skillBlockers: [],
}
const own: MemorySettings = { ...MEMORY_DEFAULTS, source: { kind: 'git', url: 'git@example.com:me/memory.git' } }

const panel = async (r: ControlRig) => (await r.dashboards()).at(-1)?.state.memory

async function machineOnHub(r: ControlRig, id: string, handlers: Parameters<ControlRig['up']>[1] = {}, status: MemoryStatus = synced): Promise<void> {
  await r.up(id, { memory: true, ...handlers })
  r.agents[id]?.send({ type: 'memoryStatus', status })
  await until(() => r.links.memoryOf(id) !== undefined)
}

eachStore('switching from the hub copy to an own repo hands over through a synced machine and retires the hub copy', async (env) => {
  const repo = fakeHubRepo()
  const r = await controlRig(env, { hubRepo: repo })
  const urls: string[] = []
  await machineOnHub(r, 'mac', { handlers: { memoryHandover: (a) => void urls.push(a.url) } })
  expect(await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })).toEqual({ ok: true })
  expect(await r.act({ type: 'memory.save', settings: own })).toEqual({ ok: true })
  expect(urls).toEqual(['git@example.com:me/memory.git'])
  expect(await loadMemorySettings(r.store.settings)).toEqual(own)
  expect(repo.readOnly).toBe(true)
  await until(async () => (await panel(r))?.hubRetired === true)
  expect(await panel(r)).toMatchObject({ saved: own, hubRetired: true })
  const sent = (r.agents.mac?.received ?? []).filter((m) => (m as { type: string }).type === 'memorySettings')
  expect(sent.at(-1)).toEqual({ type: 'memorySettings', settings: own })
  expect(await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })).toEqual({ ok: false, code: 'memory_hub_retired' })
})

eachStore('hand-over without a synced online machine is refused and nothing is saved', async (env) => {
  const repo = fakeHubRepo()
  const r = await controlRig(env, { hubRepo: repo })
  await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })
  await machineOnHub(r, 'idle', {}, { ...synced, state: 'unreachable' })
  expect(await r.act({ type: 'memory.save', settings: own })).toEqual({ ok: false, code: 'memory_handover_no_machine' })
  expect(await loadMemorySettings(r.store.settings)).toEqual(MEMORY_DEFAULTS)
  expect(repo.readOnly).toBe(false)
  expect((await panel(r))?.hubRetired ?? false).toBe(false)
})

eachStore('an agent refusal during hand-over comes back with its code', async (env) => {
  const repo = fakeHubRepo()
  const r = await controlRig(env, { hubRepo: repo })
  await machineOnHub(r, 'mac', {
    handlers: {
      memoryHandover: () => {
        throw new AgentCommandError({ code: 'memory_unrelated_history' })
      },
    },
  })
  await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })
  expect(await r.act({ type: 'memory.save', settings: own })).toEqual({ ok: false, code: 'memory_unrelated_history' })
  expect(await loadMemorySettings(r.store.settings)).toEqual(MEMORY_DEFAULTS)
  expect(repo.readOnly).toBe(false)
})

eachStore('move and link and widen go to the machine and report the result', async (env) => {
  const r = await controlRig(env)
  const moved: unknown[] = []
  await machineOnHub(r, 'mac', {
    handlers: {
      memoryMoveLink: (a) => {
        moved.push(a)
        return { backup: '/acc/skills.scherff-backup-20261215' }
      },
      memoryWiden: () => ({ added: ['skills/', 'agents/'] }),
    },
  })
  expect(await r.act({ type: 'memory.moveLink', machineId: 'mac', provider: 'claude', accountId: 'ab12cd34', entry: 'skills' })).toEqual({ ok: true })
  expect(moved).toEqual([{ provider: 'claude', accountId: 'ab12cd34', entry: 'skills' }])
  expect(await r.act({ type: 'memory.widen', machineId: 'mac' })).toEqual({ ok: true })
  await until(async () => (await r.notices()).length === 2)
  expect(await r.notices()).toEqual([
    { code: 'memory_moved', params: { entry: 'skills', backup: '/acc/skills.scherff-backup-20261215' } },
    { code: 'memory_widened', params: { paths: 'skills/, agents/' } },
  ])
  expect(await r.act({ type: 'memory.widen', machineId: 'nobody' })).toMatchObject({ ok: false, code: 'no_machine' })
})

eachStore('the hub copy is moved aside only when retired and confirmed', async (env) => {
  const repo = fakeHubRepo()
  const moves: Date[] = []
  repo.moveAside = (now) => {
    moves.push(now)
    return '/hub/git/memory.git.removed-1'
  }
  const r = await controlRig(env, { hubRepo: repo })
  await machineOnHub(r, 'mac', { handlers: { memoryHandover: () => undefined } })
  await r.act({ type: 'memory.save', settings: MEMORY_DEFAULTS })
  expect(await r.act({ type: 'memory.removeHubCopy', confirm: true })).toEqual({ ok: false, code: 'memory_not_retired' })
  await r.act({ type: 'memory.save', settings: own })
  expect(await r.act({ type: 'memory.removeHubCopy', confirm: false })).toEqual({ ok: false, code: 'remove_confirm' })
  expect(moves).toEqual([])
  expect(await r.act({ type: 'memory.removeHubCopy', confirm: true })).toEqual({ ok: true })
  expect(moves.length).toBe(1)
  expect(repo.readOnly).toBe(false)
  await until(async () => (await panel(r))?.hubRetired === false)
  expect(await r.notices()).toEqual([{ code: 'memory_hub_copy_moved', params: { path: '/hub/git/memory.git.removed-1' } }])
})
