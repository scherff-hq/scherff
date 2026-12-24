import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import { eachStore } from '../support/stores'
import { controlRig } from './support'

const MINE = { id: 'own-1', label: 'Mine', modes: [{ id: 'default', name: 'Default' }], mode: 'default' }
const SECRET = 'sk-very-secret-value'
const add = { type: 'ownAgent.add' as const, machineId: 'mac', label: 'Mine', command: 'mine --acp', env: { KEY: SECRET } }

eachStore('adding goes to that machine and the secret stays out of the store and the dashboard', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { ownAgents: [MINE], handlers: { acpAdd: () => ({ provider: 'own-1' }) } })
  expect(await r.act(add)).toEqual({ ok: true })
  expect(r.commands('mac', 'acpAdd')).toEqual([{ name: 'acpAdd', args: { label: 'Mine', command: 'mine --acp', env: { KEY: SECRET } } }])
  const state = await r.control.dashboard.state()
  expect(state.machines[0]?.ownAgents).toEqual([MINE])
  expect(JSON.stringify([state, await r.notices(), await r.control_()])).not.toContain(SECRET)
})

eachStore('a failed start comes back with its reason', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    ownAgents: [],
    handlers: {
      acpAdd: () => {
        throw new AgentCommandError({ code: 'provider_failed', params: { provider: 'Mine', machine: 'MacBook' }, detail: 'initialize: bad flag' })
      },
    },
  })
  expect(await r.act(add)).toEqual({ ok: false, code: 'own_agent_failed', params: { provider: 'Mine', error: 'initialize: bad flag' } })
})

eachStore('choosing a mode and removing reach the machine, and removing needs a confirmation', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { ownAgents: [MINE], handlers: { acpMode: () => undefined, acpRemove: () => undefined } })
  const target = { machineId: 'mac', provider: 'own-1' }
  expect(await r.act({ type: 'ownAgent.setMode', ...target, mode: 'default' })).toEqual({ ok: true })
  expect(await r.act({ type: 'ownAgent.remove', ...target, confirm: false })).toMatchObject({ ok: false, code: 'remove_confirm' })
  expect(r.commands('mac', 'acpRemove')).toEqual([])
  expect(await r.act({ type: 'ownAgent.remove', ...target, confirm: true })).toEqual({ ok: true })
  expect(r.commands('mac', 'acpRemove')).toHaveLength(1)
})

eachStore('an old agent and an offline machine are refused', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(add)).toMatchObject({ ok: false, code: 'not_implemented' })
  expect(await r.act({ ...add, machineId: 'srv' })).toEqual({ ok: false, code: 'offline' })
  expect(r.commands('mac', 'acpAdd')).toEqual([])
})
