import { createHash } from 'node:crypto'
import { describe, expect } from 'bun:test'
import { MACHINE_ID } from '@scherff/protocol'
import { createMachineRegistry } from '../../src/index'
import { rejection } from '../support/helpers'
import { eachStore } from '../support/stores'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

describe('machine registry', () => {
  eachStore('add stores only the sha-256 hash of a 32 byte token', async (env) => {
    const store = await env.open()
    const registry = createMachineRegistry({ store, clock: env.clock })
    const { id, token } = await registry.add('Laptop')
    expect(id).toBe('laptop')
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    const rows = await store.machines.list()
    expect(rows).toEqual([{ id: 'laptop', name: 'Laptop', tokenHash: sha(token), createdAt: env.clock.now() }])
    expect(JSON.stringify(rows)).not.toContain(token)
  })

  eachStore('verify accepts the issued token and nothing else', async (env) => {
    const registry = createMachineRegistry({ store: await env.open(), clock: env.clock })
    const a = await registry.add('Laptop')
    const b = await registry.add('Cloudbox')
    expect(await registry.verify(a.token)).toEqual({ id: 'laptop', name: 'Laptop' })
    expect((await registry.verify(b.token))?.id).toBe('cloudbox')
    expect(await registry.verify('')).toBeUndefined()
    expect(await registry.verify('nope')).toBeUndefined()
    expect(await registry.verify(sha(a.token))).toBeUndefined()
    expect(await registry.verify(`${a.token}x`)).toBeUndefined()
  })

  eachStore('revoke removes the machine and its token stops working', async (env) => {
    const registry = createMachineRegistry({ store: await env.open(), clock: env.clock })
    const { token } = await registry.add('Laptop')
    expect(await registry.revoke('laptop')).toBe(true)
    expect(await registry.verify(token)).toBeUndefined()
    expect(await registry.revoke('laptop')).toBe(false)
    expect(await registry.list()).toEqual([])
  })

  eachStore('adding the same name again rotates the token and keeps the id', async (env) => {
    const registry = createMachineRegistry({ store: await env.open(), clock: env.clock })
    const first = await registry.add('Laptop')
    const second = await registry.add('Laptop')
    expect(second.id).toBe('laptop')
    expect(second.token).not.toBe(first.token)
    expect(await registry.list()).toEqual([{ id: 'laptop', name: 'Laptop' }])
    expect(await registry.verify(first.token)).toBeUndefined()
    expect((await registry.verify(second.token))?.id).toBe('laptop')
  })

  eachStore('slug collisions get a suffix and ids stay valid machine ids', async (env) => {
    const registry = createMachineRegistry({ store: await env.open(), clock: env.clock })
    expect((await registry.add('Ev PC')).id).toBe('ev-pc')
    expect((await registry.add('ev-pc')).id).toBe('ev-pc-2')
    expect((await registry.add('EV PC!')).id).toBe('ev-pc-3')
    expect((await registry.add('Işık Ünal')).id).toBe('isik-unal')
    const symbols = await registry.add('***')
    expect(symbols.id).toBe('machine')
    for (const machine of await registry.list()) expect(machine.id).toMatch(MACHINE_ID)
  })

  eachStore('a blank name is refused', async (env) => {
    const registry = createMachineRegistry({ store: await env.open(), clock: env.clock })
    expect((await rejection(registry.add('   '))).message).toBe('machine name required')
    expect(await registry.list()).toEqual([])
  })

  eachStore('machines and tokens survive reopening the store', async (env) => {
    const first = createMachineRegistry({ store: await env.open(), clock: env.clock })
    const { token } = await first.add('Laptop')
    const second = createMachineRegistry({ store: await env.open(), clock: env.clock })
    expect(await second.list()).toEqual([{ id: 'laptop', name: 'Laptop' }])
    expect((await second.verify(token))?.id).toBe('laptop')
  })
})
