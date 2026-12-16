import { expect } from 'bun:test'
import type { Clock } from '../../src/index'
import type { PermissionRequest } from '@scherff/protocol'
import { createLinks, createPresence } from '../../src/index'
import type { HubSession, PresenceSink } from '../../src/index'
import { noop, until } from '../support/helpers'
import { agentFor } from '../support/links'
import { sessionRig, snap, SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const request: PermissionRequest = { type: 'permission_request', request_id: 'r1', tool_name: 'Bash', description: 'run', input_preview: 'ls' }

interface ManualClock extends Clock {
  pendingCount(): number
  fire(): void
}

function manualClock(): ManualClock {
  const timers = new Map<number, () => void>()
  let next = 0
  return {
    now: () => 0,
    setTimeout: (fn) => {
      next += 1
      timers.set(next, fn)
      return next
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number)
    },
    pendingCount: () => timers.size,
    fire: () => {
      const due = [...timers.values()]
      timers.clear()
      for (const fn of due) fn()
    },
  }
}

async function presenceRig(env: StoreEnv, gate?: () => Promise<void>, clock: Clock = env.clock) {
  const r = await sessionRig(env, [
    { id: 'mac', name: 'MacBook' },
    { id: 'srv', name: 'Server' },
  ])
  const calls: string[] = []
  const sink: PresenceSink = {
    onBridge: (s) => {
      calls.push(`bridge ${s.key}`)
      return Promise.resolve()
    },
    onMachineBack: (s, state) => {
      calls.push(`back ${s.key} ${state}`)
      return Promise.resolve()
    },
    onMachineGone: async (s) => {
      calls.push(`gone ${s.key}`)
      await gate?.()
    },
    onPermission: (s, req) => {
      calls.push(`permission ${s.key} ${req.request_id}`)
      return Promise.resolve()
    },
  }
  const links = createLinks({ log: () => noop })
  const presence = createPresence({
    directory: r.directory,
    store: r.store,
    records: r.records,
    machines: () => Promise.resolve(r.machines),
    isOnline: (id) => links.isOnline(id),
    sink,
    clock,
    graceMs: 0,
    log: () => noop,
  })
  const detach = presence.attach(links)
  const connect = (machineId: string, sessions: ReturnType<typeof snap>[], permissions?: { tag: string; request: PermissionRequest }[]) => {
    const agent = agentFor(machineId, { sessions, ...(permissions === undefined ? {} : { permissions }) })
    links.connect(agent.conn)
    return agent
  }
  return { ...r, links, presence, calls, connect, detach }
}

function must(s: HubSession | undefined): HubSession {
  if (s === undefined) throw new Error('missing session')
  return s
}

async function stored(r: Awaited<ReturnType<typeof presenceRig>>, conversationId: string) {
  return (await r.store.messages.page(conversationId, { limit: 50 })).map((m) => m.blocks)
}

eachStore('hello gives bridge handling only to sessions whose state changed, the others are told the machine is back', async (env) => {
  const r = await presenceRig(env)
  r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B, connected: false, status: 'ended' })])
  await until(() => r.calls.length === 3)
  expect(r.calls).toEqual(['bridge a@mac', 'back a@mac alive', 'back b@mac ended'])
  r.calls.length = 0
  r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B, connected: false, status: 'ended' })])
  await until(() => r.calls.length === 2)
  expect(r.calls).toEqual(['back a@mac alive', 'back b@mac ended'])
})

eachStore('a hello after a drop reattaches the live sessions to their conversations', async (env) => {
  const r = await presenceRig(env)
  const first = r.connect('mac', [snap('a', { sessionId: SID_A })])
  await until(() => r.calls.length === 2)
  const conversationId = r.directory.get('a@mac')?.conversationId
  first.conn.close(1000, 'bye')
  await until(() => r.calls.includes('gone a@mac'))
  expect(r.directory.get('a@mac')?.connected).toBe(false)
  r.calls.length = 0
  r.connect('mac', [snap('a', { sessionId: SID_A })])
  await until(() => r.calls.length === 2)
  expect(r.calls).toEqual(['bridge a@mac', 'back a@mac alive'])
  expect(r.directory.get('a@mac')).toMatchObject({ connected: true, conversationId })
  expect(await r.store.conversations.list()).toHaveLength(1)
})

eachStore('reconnect during drop: a machine that returns while its drop is processed gets no offline notice and keeps every conversation', async (env) => {
  let release = noop
  const gated = new Promise<void>((resolve) => {
    release = resolve
  })
  const r = await presenceRig(env, () => gated)
  const first = r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
  await until(() => r.calls.length === 4)
  const ids = ['a@mac', 'b@mac'].map((k) => r.directory.get(k)?.conversationId)
  r.calls.length = 0
  first.conn.close(1000, 'bye')
  await until(() => r.calls.includes('gone a@mac'))
  r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
  await until(() => r.calls.includes('back b@mac alive'))
  release()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(r.calls.filter((c) => c.startsWith('gone'))).toEqual(['gone a@mac'])
  expect(r.directory.sessionsOf('mac').every((s) => s.connected)).toBe(true)
  expect(['a@mac', 'b@mac'].map((k) => r.directory.get(k)?.conversationId)).toEqual(ids)
  expect(await r.store.conversations.list()).toHaveLength(2)
})

eachStore('a drop tells the sink about each live session once and skips stale copies', async (env) => {
  const r = await presenceRig(env)
  const mac = r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
  await until(() => r.calls.includes('back b@mac alive'))
  const srv = r.connect('srv', [snap('s', { sessionId: SID_A })])
  const owner = r.directory.get('a@mac')?.conversationId ?? ''
  await until(async () => (await stored(r, owner)).length === 1)
  expect(r.directory.isStale(must(r.directory.get('s@srv')))).toBe(true)
  r.calls.length = 0
  srv.conn.close(1000, 'bye')
  mac.conn.close(1000, 'bye')
  await until(() => r.calls.filter((c) => c.startsWith('gone')).length === 2)
  expect(r.calls.filter((c) => c.startsWith('gone')).sort()).toEqual(['gone a@mac', 'gone b@mac'])
})

eachStore('a stale copy posts one handed-off notice on the owner conversation and gets no bridge handling', async (env) => {
  const r = await presenceRig(env)
  r.connect('mac', [snap('a', { sessionId: SID_A })])
  await until(() => r.calls.length === 2)
  const conversationId = r.directory.get('a@mac')?.conversationId ?? ''
  r.calls.length = 0
  r.connect('srv', [snap('s', { sessionId: SID_A })])
  await until(async () => (await stored(r, conversationId)).length === 1)
  r.connect('srv', [snap('s', { sessionId: SID_A })])
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(await stored(r, conversationId)).toEqual([[{ type: 'notice', code: 'handed_off', params: { machine: 'MacBook' } }]])
  expect(r.calls).toEqual([])
  expect(r.directory.get('s@srv')?.conversationId).toBeUndefined()
})

eachStore('hello permissions go to the sink for live non-stale sessions only', async (env) => {
  const r = await presenceRig(env)
  r.connect(
    'mac',
    [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B, connected: false, status: 'ended' })],
    [
      { tag: 'a', request },
      { tag: 'b', request: { ...request, request_id: 'r2' } },
      { tag: 'zz', request: { ...request, request_id: 'r3' } },
    ],
  )
  await until(() => r.calls.some((c) => c.startsWith('permission')))
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(r.calls.filter((c) => c.startsWith('permission'))).toEqual(['permission a@mac r1'])
})

eachStore('two machines with the same tag and request id are told apart', async (env) => {
  const r = await presenceRig(env)
  r.connect('mac', [snap('t1', { sessionId: SID_A })], [{ tag: 't1', request }])
  r.connect('srv', [snap('t1', { sessionId: SID_B })], [{ tag: 't1', request }])
  await until(() => r.calls.filter((c) => c.startsWith('permission')).length === 2)
  expect(r.calls.filter((c) => c.startsWith('permission')).sort()).toEqual(['permission t1@mac r1', 'permission t1@srv r1'])
  const keys = ['t1@mac', 't1@srv'].map((k) => must(r.directory.get(k)).conversationId)
  expect(keys[0]).not.toBe(keys[1])
})

eachStore('a drop that reconnects within the grace leaves sessions and notices untouched', async (env) => {
  const clock = manualClock()
  const r = await presenceRig(env, undefined, clock)
  const first = r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
  await until(() => r.calls.length === 4)
  r.calls.length = 0
  first.conn.close(1006, 'blip')
  await until(() => clock.pendingCount() === 1)
  expect(r.directory.sessionsOf('mac').every((s) => s.connected)).toBe(true)
  r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
  await until(() => r.calls.length === 2)
  expect(clock.pendingCount()).toBe(0)
  clock.fire()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(r.calls.filter((c) => c.startsWith('gone'))).toEqual([])
  expect(r.directory.sessionsOf('mac').every((s) => s.connected)).toBe(true)
})

eachStore('a machine still gone after the grace gets one gone call per live session', async (env) => {
  const clock = manualClock()
  const r = await presenceRig(env, undefined, clock)
  const first = r.connect('mac', [snap('a', { sessionId: SID_A }), snap('b', { sessionId: SID_B })])
  await until(() => r.calls.length === 4)
  r.calls.length = 0
  first.conn.close(1006, 'lost')
  await until(() => clock.pendingCount() === 1)
  expect(r.calls).toEqual([])
  clock.fire()
  await until(() => r.calls.filter((c) => c.startsWith('gone')).length === 2)
  expect(r.calls.filter((c) => c.startsWith('gone')).sort()).toEqual(['gone a@mac', 'gone b@mac'])
  expect(r.directory.sessionsOf('mac').every((s) => !s.connected)).toBe(true)
})

eachStore('two quick drops keep a single timer and detaching clears it', async (env) => {
  const clock = manualClock()
  const r = await presenceRig(env, undefined, clock)
  const first = r.connect('mac', [snap('a', { sessionId: SID_A })])
  await until(() => r.calls.length === 2)
  first.conn.close(1006, 'lost')
  await until(() => clock.pendingCount() === 1)
  const second = r.connect('mac', [snap('a', { sessionId: SID_A })])
  second.conn.close(1006, 'lost again')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(clock.pendingCount()).toBe(1)
  clock.fire()
  await until(() => r.calls.includes('gone a@mac'))
  expect(r.calls.filter((c) => c.startsWith('gone'))).toEqual(['gone a@mac'])
  const third = r.connect('mac', [snap('a', { sessionId: SID_A })])
  third.conn.close(1006, 'again')
  await until(() => clock.pendingCount() === 1)
  r.detach()
  expect(clock.pendingCount()).toBe(0)
})

eachStore('a timer that fires at once does not leave a stale slot that blocks the next drop', async (env) => {
  const r = await presenceRig(env, undefined, { ...env.clock, setTimeout: (fn) => (fn(), 0) })
  const first = r.connect('mac', [snap('a', { sessionId: SID_A })])
  await until(() => r.calls.length === 2)
  first.conn.close(1006, 'lost')
  await until(() => r.calls.includes('gone a@mac'))
  r.calls.length = 0
  const second = r.connect('mac', [snap('a', { sessionId: SID_A })])
  await until(() => r.calls.length === 2)
  second.conn.close(1006, 'lost again')
  await until(() => r.calls.includes('gone a@mac'))
})
