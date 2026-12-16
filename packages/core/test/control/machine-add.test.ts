import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { createMachineRegistry } from '../../src/index'
import { controlRig } from './support'

const add = (name: string) => ({ type: 'machine.add' as const, name })

eachStore('adding a machine returns its id and a token the registry accepts', async (env) => {
  const r = await controlRig(env)
  const result = await r.act(add('Laptop'))
  if (!result.ok || result.issued === undefined) throw new Error('no machine issued')
  expect(result.issued.machineId).toBe('laptop')
  expect(Buffer.from(result.issued.token, 'base64url')).toHaveLength(32)
  const registry = createMachineRegistry({ store: r.store, clock: env.clock })
  expect(await registry.verify(result.issued.token)).toEqual({ id: 'laptop', name: 'Laptop' })
})

eachStore('adding a name that already exists is refused and the live token keeps working', async (env) => {
  const r = await controlRig(env)
  const first = await r.act(add('Laptop'))
  if (!first.ok || first.issued === undefined) throw new Error('no machine issued')
  expect(await r.act(add('Laptop'))).toEqual({ ok: false, code: 'machine_exists', params: { name: 'Laptop' } })
  const registry = createMachineRegistry({ store: r.store, clock: env.clock })
  expect(await registry.verify(first.issued.token)).toEqual({ id: 'laptop', name: 'Laptop' })
  expect(await registry.list()).toHaveLength(1)
})

eachStore('the command line registry still rotates the token of an existing name', async (env) => {
  const r = await controlRig(env)
  const registry = createMachineRegistry({ store: r.store, clock: env.clock })
  const first = await registry.add('Laptop')
  const second = await registry.add('Laptop')
  expect(second.id).toBe(first.id)
  expect(await registry.verify(first.token)).toBeUndefined()
  expect(await registry.verify(second.token)).toEqual({ id: 'laptop', name: 'Laptop' })
})

eachStore('the issued machine carries the agent url of the hub and the slug id of a spaced name', async (env) => {
  const r = await controlRig(env, { config: { agent: { path: '/hub', url: 'wss://hub.example.test/hub' } } })
  const result = await r.act(add('My Laptop'))
  if (!result.ok || result.issued === undefined) throw new Error('no machine issued')
  expect(result.issued).toMatchObject({ machineId: 'my-laptop', agentUrl: 'wss://hub.example.test/hub', agentPath: '/hub' })
})

eachStore('without a public origin the issued machine carries only the agent path', async (env) => {
  const r = await controlRig(env, { config: { agent: { path: '/hub' } } })
  const result = await r.act(add('Laptop'))
  if (!result.ok || result.issued === undefined) throw new Error('no machine issued')
  expect(result.issued.agentPath).toBe('/hub')
  expect('agentUrl' in result.issued).toBe(false)
})

eachStore('a blank name is refused like the command line and issues nothing', async (env) => {
  const r = await controlRig(env)
  for (const name of ['', '   ']) expect(await r.act(add(name))).toEqual({ ok: false, code: 'invalid_command', params: { field: 'name' } })
  const registry = createMachineRegistry({ store: r.store, clock: env.clock })
  expect(await registry.list()).toEqual([])
})
