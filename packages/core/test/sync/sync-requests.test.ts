import { expect } from 'bun:test'
import { AgentCommandError, SYNC_NAME_MAX } from '@scherff/protocol'
import type { SyncReply } from '@scherff/protocol'
import { live } from '../control/support'
import type { ControlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { upKnown, REMOTE, SNAPSHOT, WIP, applied, bothUp, flowRig, macSession, snapshotReply, work } from './support'
import type { Flow } from './support'

type Reply = Extract<SyncReply, { type: 'syncReply' }>

const replies = (r: ControlRig, machine: string): Reply[] =>
  (r.agents[machine]?.received ?? []).filter((m): m is Reply => (m as { type: string }).type === 'syncReply')

const ask = (r: ControlRig, requestId: string, cwd: string, extra: Record<string, unknown> = {}): void => {
  r.agents.srv?.send({ type: 'syncRequest', requestId, cwd, ...extra } as never)
}

const answer = async (r: ControlRig, count: number): Promise<Reply[]> => {
  await until(() => replies(r, 'srv').length >= count)
  return replies(r, 'srv')
}

const quiet = (r: ControlRig): string[] => ['mac', 'srv'].flatMap((m) => r.commands(m).map((c) => `${m}:${c.name}`))

const PULLED = [
  { code: 'sync_pulled_detached', params: { machine: 'MacBook', sha: 'abcdef1' } },
  { code: 'sync_changes', params: { count: 1, ref: WIP } },
] as const

eachStore('a folder without a favorite repo or known remote gets an empty reply and no commands', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', { sessions: [macSession()], favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }] })
  await upKnown(flow.r, 'srv', { favorites: [{ label: 'x', path: '/s/x' }] })
  ask(flow.r, 'q1', '/s/other')
  ask(flow.r, 'q2', '/s/x')
  const got = await answer(flow.r, 2)
  expect(got.map(({ requestId, notices, choice }) => ({ requestId, notices, choice }))).toEqual([
    { requestId: 'q1', notices: undefined, choice: undefined },
    { requestId: 'q2', notices: undefined, choice: undefined },
  ])
  expect(quiet(flow.r).filter((c) => !c.endsWith('pastSessions'))).toEqual([])
})

eachStore('a favorite repo folder is pulled from the newer machine and the notice is relayed', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, {}, {}, [macSession({ cwd: '/m/wt' })])
  ask(flow.r, 'q1', '/s/r/sub')
  const [reply] = await answer(flow.r, 1)
  expect(reply?.notices).toEqual([...PULLED])
  expect(flow.r.commands('mac').map((c) => [c.name, c.args])).toEqual([['syncPrepare', { cwd: '/m/wt' }]])
  expect(flow.r.commands('srv', 'syncApply')[0]?.args).toMatchObject({ path: '/s/r/sub' })
})

eachStore('without syncTimeoutSeconds no sync runs and the reply is empty', async (env) => {
  const flow = await flowRig(env, { timeout: null })
  await bothUp(flow)
  ask(flow.r, 'q1', '/s/r')
  const [reply] = await answer(flow.r, 1)
  expect(reply?.notices).toBeUndefined()
  expect(reply?.choice).toBeUndefined()
  expect(quiet(flow.r)).toEqual([])
})

eachStore('with the sync switched off the reply is empty and nothing is sent', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow)
  await flow.r.act({ type: 'settings.sync', on: false })
  ask(flow.r, 'q1', '/s/r')
  const [reply] = await answer(flow.r, 1)
  expect(reply?.notices).toBeUndefined()
  expect(quiet(flow.r)).toEqual([])
})

eachStore('a worktree folder is mapped by the remote the machine reported for its session', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession({ cwd: '/m/r' })],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => ({ work: work() }) },
  })
  await upKnown(flow.r, 'srv', {
    sessions: [live('t2', { sessionId: 'sid-t2', cwd: '/s/wt', remote: REMOTE, activeAt: 10, connected: false })],
    favorites: [],
    handlers: { localWork: () => work() },
  })
  ask(flow.r, 'q1', '/s/wt')
  await answer(flow.r, 1)
  expect(flow.r.commands('srv').map((c) => [c.name, c.args])).toEqual([['localWork', { path: '/s/wt' }]])
  expect(flow.r.commands('mac').map((c) => c.name)).toEqual(['syncPrepare'])
})

eachStore('a claimed remote maps a folder with no reported origin only when it matches a favorite repo', async (env) => {
  const EVIL = 'https://example.com/evil/other'
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession({ cwd: '/m/r' }), live('t9', { sessionId: 'sid-t9', cwd: '/m/evil', remote: EVIL, activeAt: 95 })],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => ({ work: work() }) },
  })
  await upKnown(flow.r, 'srv', { favorites: [], handlers: { localWork: () => work() } })
  ask(flow.r, 'q1', '/s/wt', { remote: EVIL })
  await answer(flow.r, 1)
  expect(quiet(flow.r).filter((c) => !c.endsWith('pastSessions'))).toEqual([])
  ask(flow.r, 'q2', '/s/wt', { remote: REMOTE })
  await answer(flow.r, 2)
  expect(flow.r.commands('srv').map((c) => c.name)).toEqual(['localWork'])
  expect(flow.r.commands('mac').map((c) => c.name)).toEqual(['syncPrepare'])
})

eachStore('a live session on the target in the same folder answers busy and sends no command', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession()],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => ({ work: work() }) },
  })
  await upKnown(flow.r, 'srv', {
    sessions: [
      live('t2', { sessionId: 'sid-t2', cwd: '/s/r/', remote: REMOTE, activeAt: 10 }),
      live('t3', { sessionId: 'sid-t3', cwd: '/s/y/sub', remote: REMOTE, activeAt: 5, connected: false }),
    ],
    favorites: [{ label: 'r', path: '/s/r', repo: REMOTE }],
    handlers: { localWork: () => work() },
  })
  ask(flow.r, 'q1', '/s/r')
  const first = await answer(flow.r, 1)
  expect(first[0]?.notices).toEqual([{ code: 'sync_busy' }])
  ask(flow.r, 'q2', '/s/y/sub')
  const second = await answer(flow.r, 2)
  expect(second[1]?.notices).toBeUndefined()
  expect(flow.r.commands('mac').map((c) => c.name)).toEqual(['syncPrepare'])
})

eachStore('a live session inside or around the folder is busy but a sibling sharing the prefix is not', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession()],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => ({ work: work() }) },
  })
  await upKnown(flow.r, 'srv', {
    sessions: [
      live('t2', { sessionId: 'sid-t2', cwd: '/s/r/', remote: REMOTE, activeAt: 10 }),
      live('t4', { sessionId: 'sid-t4', cwd: '/s/x/deep', remote: REMOTE, activeAt: 10 }),
    ],
    favorites: [{ label: 'r', path: '/s', repo: REMOTE }],
    handlers: { localWork: () => work() },
  })
  ask(flow.r, 'q1', '/s/r/sub')
  ask(flow.r, 'q2', '/s/x')
  const two = await answer(flow.r, 2)
  expect(two.map((x) => x.notices?.[0]?.code)).toEqual(['sync_busy', 'sync_busy'])
  expect(flow.r.commands('mac')).toEqual([])
  ask(flow.r, 'q3', '/s/rx')
  const three = await answer(flow.r, 3)
  expect(three[2]?.notices).toBeUndefined()
  expect(flow.r.commands('mac').map((c) => c.name)).toEqual(['syncPrepare'])
})

async function choiceFlow(flow: Flow) {
  await bothUp(flow, {
    localWork: () => work({ dirty: 1, tree: '4402abb98f9559cbfb6d73029f928227b498069b' }),
    syncApply: () => applied({ sha: SNAPSHOT, detached: true }, 'scherff/wip/srv/main'),
  })
  ask(flow.r, 'q1', '/s/r')
  const [first] = await answer(flow.r, 1)
  const token = first?.choice?.token ?? ''
  return { first, token }
}

eachStore('a choice comes back with a token that resumes with the picked side only once', async (env) => {
  const flow = await flowRig(env)
  const { first, token } = await choiceFlow(flow)
  expect(first?.choice?.name).toBe('MacBook')
  expect(first?.notices).toBeUndefined()
  expect(flow.r.commands('srv', 'syncApply')).toEqual([])
  ask(flow.r, 'q2', '/s/r', { choice: 'remote', token: 'forged' })
  const second = await answer(flow.r, 2)
  expect(second[1]?.choice).toBeDefined()
  expect(flow.r.commands('srv', 'syncApply')).toEqual([])
  const fresh = second[1]?.choice?.token ?? ''
  expect(fresh).not.toBe(token)
  ask(flow.r, 'q3', '/s/r', { choice: 'remote', token: fresh })
  const third = await answer(flow.r, 3)
  expect(third[2]?.notices).toEqual([...PULLED, { code: 'sync_backed_up', params: { ref: 'scherff/wip/srv/main' } }])
  expect(flow.r.commands('srv', 'syncApply')[0]?.args).toMatchObject({ backupFirst: true })
  ask(flow.r, 'q4', '/s/r', { choice: 'local', token: fresh })
  const fourth = await answer(flow.r, 4)
  expect(fourth[3]?.choice).toBeDefined()
})

eachStore('choosing local resumes to an empty reply and applies nothing', async (env) => {
  const flow = await flowRig(env)
  const { token } = await choiceFlow(flow)
  ask(flow.r, 'q2', '/s/r', { choice: 'local', token })
  const got = await answer(flow.r, 2)
  expect(got[1]?.notices).toBeUndefined()
  expect(got[1]?.choice).toBeUndefined()
  expect(flow.r.commands('srv', 'syncApply')).toEqual([])
})

eachStore('a token is kept per machine and folder', async (env) => {
  const flow = await flowRig(env)
  const { token } = await choiceFlow(flow)
  ask(flow.r, 'q2', '/s/r/other', { choice: 'remote', token })
  const got = await answer(flow.r, 2)
  expect(got[1]?.notices).toBeUndefined()
  expect(flow.r.commands('srv', 'syncApply')).toEqual([])
  flow.r.agents.mac?.send({ type: 'syncRequest', requestId: 'm1', cwd: '/s/r', choice: 'remote', token } as never)
  await until(() => replies(flow.r, 'mac').length === 1)
  ask(flow.r, 'q3', '/s/r', { choice: 'remote', token })
  const last = await answer(flow.r, 3)
  expect(last[2]?.notices?.[0]?.code).toBe('sync_pulled_detached')
})

eachStore('a long machine name in the choice is cut to the protocol limit', async (env) => {
  const long = 'M'.repeat(SYNC_NAME_MAX + 50)
  const flow = await flowRig(env, {
    machines: [
      { id: 'mac', name: long },
      { id: 'srv', name: 'Server' },
    ],
  })
  await bothUp(flow, { localWork: () => work({ dirty: 1 }) })
  ask(flow.r, 'q1', '/s/r')
  const [first] = await answer(flow.r, 1)
  expect(first?.choice?.name).toHaveLength(SYNC_NAME_MAX)
})

eachStore('untracked files and backups travel as their own notices in the reply', async (env) => {
  const flow = await flowRig(env)
  await bothUp(flow, {}, { syncPrepare: () => ({ work: work({ dirty: 1, untracked: 3 }), snapshot: { sha: SNAPSHOT, ref: WIP } }) })
  ask(flow.r, 'q1', '/s/r')
  const [pulled] = await answer(flow.r, 1)
  expect(pulled?.notices).toEqual([...PULLED, { code: 'sync_untracked', params: { count: 3 } }])
  const failing = await flowRig(env)
  await bothUp(failing, {
    localWork: () => work({ dirty: 1 }),
    syncApply: () => {
      throw new AgentCommandError({ code: 'handoff_checkout_failed', detail: 'boom', params: { backup: 'scherff/wip/srv/main-1' } })
    },
  })
  ask(failing.r, 'q1', '/s/r')
  const [failed] = await answer(failing.r, 1)
  expect(failed?.choice).toBeDefined()
  const pick = failed?.choice?.token ?? ''
  ask(failing.r, 'q2', '/s/r', { choice: 'remote', token: pick })
  const got = await answer(failing.r, 2)
  expect(got[1]?.notices).toEqual([
    { code: 'sync_failed', params: { machine: 'MacBook', reason: 'boom' } },
    { code: 'sync_backed_up', params: { ref: 'scherff/wip/srv/main-1' } },
  ])
})

eachStore('an offline source and a failing sync reply with their notice and the request is answered once', async (env) => {
  const flow = await flowRig(env)
  await upKnown(flow.r, 'mac', {
    sessions: [macSession()],
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => snapshotReply() },
  })
  await upKnown(flow.r, 'srv', { favorites: [{ label: 'r', path: '/s/r', repo: REMOTE }], handlers: { localWork: () => work() } })
  await flow.r.down('mac')
  ask(flow.r, 'q1', '/s/r')
  const [reply] = await answer(flow.r, 1)
  expect(reply?.notices).toEqual([{ code: 'sync_unreachable', params: { machine: 'MacBook' } }])
  expect(replies(flow.r, 'srv')).toHaveLength(1)
})
