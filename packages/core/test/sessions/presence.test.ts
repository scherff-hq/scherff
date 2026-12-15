import { expect } from 'bun:test'
import type { PermissionRequest } from '@scherff/protocol'
import { createLinks, createPresence } from '../../src/index'
import type { HubSession, PresenceSink } from '../../src/index'
import { noop, until } from '../support/helpers'
import { agentFor } from '../support/links'
import { sessionRig, snap, SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const request: PermissionRequest = { type: 'permission_request', request_id: 'r1', tool_name: 'Bash', description: 'run', input_preview: 'ls' }

async function presenceRig(env: StoreEnv, gate?: () => Promise<void>) {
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
    log: () => noop,
  })
  presence.attach(links)
  const connect = (machineId: string, sessions: ReturnType<typeof snap>[], permissions?: { tag: string; request: PermissionRequest }[]) => {
    const agent = agentFor(machineId, { sessions, ...(permissions === undefined ? {} : { permissions }) })
    links.connect(agent.conn)
    return agent
  }
  return { ...r, links, presence, calls, connect }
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
