import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { eachStore } from '../../packages/core/test/support/stores'
import { rejection, until } from '../../packages/core/test/support/helpers'
import { rawSocket } from '../../packages/core/test/support/ws'
import { cleanupDirs } from '../../packages/agent/test/support/sessions'
import { hubConfig, world } from './support'
import { createCore, realClock } from '@scherff/core'
import { FakeAdapter } from '../../packages/core/test/support/fake-adapter'

async function dashboard(w: Awaited<ReturnType<typeof world>>) {
  const ctx = w.adapter.ctx
  if (ctx === undefined) throw new Error('adapter not started')
  return ctx.dashboard()
}

eachStore('the hub starts from a home folder on its own port and stops without leaving anything open', async (env) => {
  const adapter = new FakeAdapter('fake')
  const core = createCore({ home: env.home, config: hubConfig(env), adapters: [adapter] })
  const { port } = await core.start()
  expect(port).toBeGreaterThan(0)
  expect(adapter.ctx).toBeDefined()
  if (env.kind === 'sqlite') {
    expect(existsSync(join(env.home, 'hub.db'))).toBe(true)
    expect(statSync(join(env.home, 'hub.db')).mode & 0o777).toBe(0o600)
  }
  const sock = rawSocket(`ws://127.0.0.1:${String(port)}/agent`)
  await until(() => sock.close !== undefined)
  expect(sock.open).toBe(false)
  await core.stop()
  await core.stop()
  expect(adapter.stopped).toBe(true)
  const after = rawSocket(`ws://127.0.0.1:${String(port)}/agent`)
  await until(() => after.close !== undefined)
  expect(after.open).toBe(false)
  cleanupDirs()
})

eachStore('agents authenticate with their machine token and are shown by the name the hub registered', async (env) => {
  const w = await world(env)
  try {
    const mac = await w.machine('MacBook')
    await w.machine('Server')
    const rig = await w.agent('MacBook')
    expect(rig.config.machineId).toBe(mac.id)
    await until(async () => (await dashboard(w)).machines.some((m) => m.id === mac.id && m.online))
    const state = await dashboard(w)
    expect(state.machines.map((m) => ({ name: m.name, online: m.online })).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'MacBook', online: true },
      { name: 'Server', online: false },
    ])
    const bad = rawSocket(`ws://127.0.0.1:${String(w.port)}/agent`, 'nope')
    await until(() => bad.close !== undefined)
    expect(bad.open).toBe(false)
    expect((await dashboard(w)).machines.filter((m) => m.online).map((m) => m.name)).toEqual(['MacBook'])
    expect(readdirSync(env.home).includes('hub.log')).toBe(true)
  } finally {
    await w.stop()
    cleanupDirs()
  }
})

eachStore('a revoked machine is dropped and an unknown button id answers action_stale', async (env) => {
  const w = await world(env)
  try {
    const mac = await w.machine('MacBook')
    await w.agent('MacBook', {})
    await until(async () => (await dashboard(w)).machines.some((m) => m.id === mac.id && m.online))
    const ctx = w.adapter.ctx
    if (ctx === undefined) throw new Error('adapter not started')
    expect(await ctx.send({ type: 'invokeAction', actionId: '0'.repeat(26) })).toEqual({ ok: false, code: 'action_stale' })
    expect(await w.core.machines.revoke(mac.id)).toBe(true)
    expect((await w.core.machines.list()).map((m) => m.id)).toEqual([])
  } finally {
    await w.stop()
    cleanupDirs()
  }
})

const HOUR = 60 * 60 * 1000

function trackedClock() {
  const pending = new Set<unknown>()
  return {
    pending,
    now: () => Date.now(),
    setTimeout: (fn: () => void, ms: number) => {
      const handle = setTimeout(() => {
        pending.delete(handle)
        fn()
      }, ms)
      if (ms >= HOUR) pending.add(handle)
      return handle
    },
    clearTimeout: (handle: unknown) => {
      pending.delete(handle)
      clearTimeout(handle as ReturnType<typeof setTimeout>)
    },
  }
}

eachStore('stopping while the hub is still starting leaves no sweep timer behind', async (env) => {
  const clock = trackedClock()
  const core = createCore({ home: env.home, config: hubConfig(env), adapters: [new FakeAdapter('fake')], clock })
  await Promise.all([core.start().catch(() => undefined), core.stop()])
  expect(clock.pending.size).toBe(0)
  cleanupDirs()
})

eachStore('a start that fails after the adapters started stops them and leaves no timer behind', async (env) => {
  const clock = trackedClock()
  const taken = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
  const adapter = new FakeAdapter('fake')
  const core = createCore({ home: env.home, config: hubConfig(env, { port: Number(taken.port) }), adapters: [adapter], clock })
  try {
    await rejection(core.start())
    expect(adapter.stopped).toBe(true)
    await core.stop()
    expect(clock.pending.size).toBe(0)
  } finally {
    await taken.stop(true)
    cleanupDirs()
  }
})

eachStore('the grace period is armed in milliseconds from the configured seconds', async (env) => {
  const delays: number[] = []
  const clock = {
    ...realClock,
    setTimeout: (fn: () => void, ms: number) => {
      delays.push(ms)
      return realClock.setTimeout(fn, ms)
    },
  }
  const w = await world(env, { config: { machineGraceSeconds: 7 }, clock })
  try {
    const mac = await w.agent('MacBook')
    await until(async () => (await dashboard(w)).machines.some((m) => m.id === mac.config.machineId && m.online))
    expect(delays).not.toContain(7000)
    await mac.stop()
    await until(() => delays.includes(7000))
  } finally {
    await w.stop()
    cleanupDirs()
  }
})
