import { expect } from 'bun:test'
import type { Action, Message } from '@scherff/sdk'
import { live } from '../control/support'
import type { ControlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { upKnown, REMOTE, SNAPSHOT, WIP, applied, bothUp, flowRig, macSession, snapshotReply, srvHandlers, work } from './support'
import type { Flow } from './support'

const startOn = (cwd = '/s/r'): Action => ({ type: 'session.start', machineId: 'srv', cwd })

const PULLED = [
  { code: 'sync_pulled_detached', params: { machine: 'MacBook', sha: 'abcdef1' } },
  { code: 'sync_changes', params: { count: 1, ref: WIP } },
]

const noticesOf = (messages: Message[]): { code: string; params?: Record<string, string | number> }[] =>
  messages
    .flatMap((m) => m.blocks)
    .flatMap((b) => (b.type === 'notice' ? [b.params === undefined ? { code: b.code } : { code: b.code, params: b.params }] : []))

const choiceMessage = async (r: ControlRig): Promise<Message> => {
  await until(async () => (await r.control_()).some((m) => m.actions.length > 0))
  await r.control.settled()
  const found = (await r.control_()).find((m) => m.actions.length > 0)
  if (found === undefined) throw new Error('no choice message')
  return found
}

const button = (message: Message, index: number): Action => {
  const action = message.actions.flat()[index]?.action
  if (action === undefined) throw new Error('no button')
  return action
}

const dirtyHere = (flow: Flow, extra = {}) =>
  srvHandlers(flow, { localWork: () => work({ dirty: 1, tree: '4402abb98f9559cbfb6d73029f928227b498069b' }), ...extra })

eachStore('a start on the older machine pulls the newer state first, says so and repeats it once in the session', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, {
    syncApply: () => {
      flow.events.push('sync')
      return applied({ sha: SNAPSHOT, detached: true })
    },
  })
  expect(await flow.r.act(startOn())).toEqual({ ok: true })
  await flow.r.control.settled()
  expect(flow.events).toEqual(['sync', 'start'])
  expect(flow.r.commands('mac', 'syncPrepare')[0]?.args).toEqual({ cwd: '/m/r' })
  expect(noticesOf(await flow.r.control_())).toEqual(PULLED)
  expect((await flow.r.control_())[0]?.notify).toBe(false)
  const session = live('tnew', { cwd: '/s/r', sessionId: 'sid-new' })
  await flow.r.hook('srv', 'tnew', 'SessionStart', { cwd: '/s/r', session_id: 'sid-new' }, session)
  await flow.r.hook('srv', 'tnew', 'UserPromptSubmit', { cwd: '/s/r', session_id: 'sid-new' }, session)
  const repeated = (await flow.r.all('tnew@srv')).flatMap((m) => m.blocks).filter((b) => b.type === 'notice' && b.code.startsWith('sync_pulled'))
  expect(repeated).toHaveLength(1)
})

eachStore('a pulled notice is not repeated in a session that appears after ten minutes', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow)
  await flow.r.act(startOn())
  await flow.r.control.settled()
  env.clock.advance(600_001)
  await flow.r.hook('srv', 'tlate', 'SessionStart', { cwd: '/s/r', session_id: 'sid-late' }, live('tlate', { cwd: '/s/r', sessionId: 'sid-late' }))
  expect((await flow.r.all('tlate@srv')).flatMap((m) => m.blocks).some((b) => b.type === 'notice' && b.code === 'sync_pulled')).toBe(false)
})

eachStore('a choice shows both buttons and launches only after a pick that re-runs the sync with it', async (env) => {
  const flow = await flowRig(env)
  await bothUp(
    flow,
    dirtyHere(flow, {
      syncApply: (args: { backupFirst?: boolean }) => {
        flow.events.push(`apply${args.backupFirst === true ? ' backup' : ''}`)
        return applied({ sha: SNAPSHOT, detached: true })
      },
    }),
  )
  await flow.r.act(startOn())
  const ask = await choiceMessage(flow.r)
  expect(flow.events).toEqual([])
  expect(ask.blocks).toEqual([{ type: 'notice', code: 'sync_choice', params: { machine: 'MacBook' } }])
  expect(ask.notify).toBe(true)
  expect(ask.actions.flat().map((b) => b.label)).toEqual([{ code: 'sync_keepLocal' }, { code: 'sync_takeRemote', params: { machine: 'MacBook' } }])
  expect(await flow.r.act(button(ask, 1))).toEqual({ ok: true })
  await flow.r.control.settled()
  expect(flow.events).toEqual(['apply backup', 'start'])
  for (const notice of PULLED) expect(noticesOf(await flow.r.control_())).toContainEqual(notice)
  expect(await flow.r.act(button(ask, 1))).toEqual({ ok: false, code: 'action_stale' })
  await flow.r.control.settled()
  expect(flow.events).toEqual(['apply backup', 'start'])
  const after = (await flow.r.control_()).find((m) => m.id === ask.id)
  expect(after?.blocks).toEqual([{ type: 'notice', code: 'sync_takeRemote', params: { machine: 'MacBook' } }])
  expect(after?.actions).toEqual([])
})

eachStore('keeping the local side re-runs the sync with local and launches without applying', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, dirtyHere(flow))
  await flow.r.act(startOn())
  const ask = await choiceMessage(flow.r)
  expect(await flow.r.act(button(ask, 0))).toEqual({ ok: true })
  await flow.r.control.settled()
  expect(flow.events).toEqual(['start'])
  expect(flow.r.commands('srv', 'syncApply')).toEqual([])
  expect((await flow.r.control_()).find((m) => m.id === ask.id)?.blocks).toEqual([{ type: 'notice', code: 'sync_keepLocal' }])
})

eachStore('a choice pressed after ten minutes runs nothing and the message says it expired', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, dirtyHere(flow))
  await flow.r.act(startOn())
  const ask = await choiceMessage(flow.r)
  env.clock.advance(600_001)
  expect(await flow.r.act(button(ask, 1))).toEqual({ ok: false, code: 'action_stale' })
  await flow.r.control.settled()
  expect(flow.events).toEqual([])
  expect((await flow.r.control_()).find((m) => m.id === ask.id)?.blocks).toEqual([{ type: 'notice', code: 'sync_expired' }])
})

eachStore('exactly ten minutes still counts and an unknown token is stale', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, dirtyHere(flow))
  await flow.r.act(startOn())
  const ask = await choiceMessage(flow.r)
  expect(await flow.r.act({ type: 'sync.choose', token: 'deadbeef', choice: 'remote' })).toEqual({ ok: false, code: 'action_stale' })
  env.clock.advance(600_000)
  expect(await flow.r.act(button(ask, 0))).toEqual({ ok: true })
  await flow.r.control.settled()
  expect(flow.events).toEqual(['start'])
})

eachStore('a pick while the launch is running or the machine is offline changes nothing and keeps the token', async (env) => {
  const flow = await flowRig(env)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await bothUp(flow, dirtyHere(flow, { launch: () => held.then(() => ({ tag: 'n1' })) }))
  await flow.r.act(startOn())
  const ask = await choiceMessage(flow.r)
  await flow.r.down('srv')
  expect(await flow.r.act(button(ask, 0))).toEqual({ ok: false, code: 'offline' })
  await upKnown(flow.r, 'srv', {
    favorites: [{ label: 'r', path: '/s/r', repo: REMOTE }],
    handlers: dirtyHere(flow, { launch: () => held.then(() => ({ tag: 'n1' })) }),
  })
  expect(await flow.r.act(button(ask, 0))).toEqual({ ok: true })
  await until(() => flow.r.commands('srv', 'launch').length === 1)
  expect(await flow.r.act(startOn())).toEqual({ ok: true })
  release()
  await flow.r.control.settled()
  expect(flow.r.commands('srv', 'launch')).toHaveLength(1)
})

eachStore('a kept notice on a resume is posted and the session resumes', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow)
  await flow.r.down('mac')
  await flow.r.act({ type: 'session.resumePast', machineId: 'srv', cwd: '/s/r', sessionId: 'cafe0001', provider: 'claude' })
  await flow.r.control.settled()
  expect(flow.events).toEqual(['resume'])
  expect(noticesOf(await flow.r.control_())).toEqual([{ code: 'sync_unreachable', params: { machine: 'MacBook' } }])
})

eachStore('resuming a worktree session outside the favorites syncs with the recorded remote and its session id', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession()],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => snapshotReply() },
  })
  await upKnown(flow.r, 'srv', {
    sessions: [live('wt', { sessionId: 'wt-session-1', cwd: '/s/wt', remote: REMOTE, activeAt: 10, connected: false })],
    favorites: [],
    handlers: srvHandlers(flow),
  })
  await flow.r.act({ type: 'session.resumePast', machineId: 'srv', cwd: '/s/wt', sessionId: 'wt-session-1' })
  await flow.r.control.settled()
  expect(flow.r.commands('srv', 'localWork')[0]?.args).toEqual({ path: '/s/wt', sessionId: 'wt-session-1' })
  expect(flow.events).toEqual(['resume'])
  await flow.r.act(startOn('/s/wt'))
  await flow.r.control.settled()
  expect(flow.r.commands('srv', 'localWork')).toHaveLength(1)
  expect(flow.events).toEqual(['resume', 'start'])
})

eachStore('a favorite without a repo launches at once with no sync call', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession()],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => snapshotReply() },
  })
  await upKnown(flow.r, 'srv', { favorites: [{ label: 'notes', path: '/s/notes' }], handlers: srvHandlers(flow) })
  await flow.r.act(startOn('/s/notes'))
  await flow.r.control.settled()
  expect(flow.events).toEqual(['start'])
  expect(flow.r.commands('srv').map((c) => c.name)).toEqual(['launch'])
  expect(flow.r.commands('mac', 'syncPrepare')).toEqual([])
})

eachStore('a failing sync still launches and says why', async (env) => {
  const flow = await flowRig(env)
  await bothUp(
    flow,
    {},
    {
      syncPrepare: () => {
        throw new Error('git push failed: denied')
      },
    },
  )
  await flow.r.act(startOn())
  await flow.r.control.settled()
  expect(flow.events).toEqual(['start'])
  expect(noticesOf(await flow.r.control_())).toEqual([{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'git push failed: denied' } }])
})

eachStore('a launch that fails after a sync drops the pending notice', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, {
    launch: () => {
      throw new Error('boom')
    },
  })
  await flow.r.act(startOn())
  await flow.r.control.settled()
  await flow.r.hook('srv', 'tnew', 'SessionStart', { cwd: '/s/r', session_id: 'sid-new' }, live('tnew', { cwd: '/s/r', sessionId: 'sid-new' }))
  expect((await flow.r.all('tnew@srv')).flatMap((m) => m.blocks).some((b) => b.type === 'notice' && b.code === 'sync_pulled')).toBe(false)
  expect(noticesOf(await flow.r.control_()).map((n) => n.code)).toContain('launch_failed_on')
})

eachStore('switching the sync off launches with no sync commands and it survives a reopened store', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow)
  await flow.r.act({ type: 'settings.sync', on: false })
  await flow.r.act(startOn())
  await flow.r.control.settled()
  expect(flow.events).toEqual(['start'])
  expect(flow.r.commands('mac', 'syncPrepare')).toEqual([])
  expect(flow.r.commands('srv', 'localWork')).toEqual([])
  expect(await (await env.open()).settings.syncOn()).toBe(false)
})

eachStore('without syncTimeoutSeconds there is no gate and a launch runs straight away', async (env) => {
  const flow = await flowRig(env, { timeout: null })
  await bothUp(flow)
  expect(flow.r.control.launch.gate).toBeUndefined()
  await flow.r.act(startOn())
  await flow.r.control.settled()
  expect(flow.events).toEqual(['start'])
  expect(flow.r.commands('mac', 'syncPrepare')).toEqual([])
})
