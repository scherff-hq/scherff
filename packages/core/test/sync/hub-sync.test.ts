import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { SyncOutcome } from '../../src/index'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { REMOTE, SHA_A, SNAPSHOT, WIP, applied, at, unitSync, work } from './support'

const pulledSnapshot = (over: Record<string, unknown> = {}) => ({
  work: work({ dirty: 1, tree: 'a547db31280d14f095c760a23a7523d0b1e55fe6', ...over }),
  snapshot: { sha: SNAPSHOT, ref: WIP },
})

eachStore('a missing remote, a missing timeout or a switched off sync end in none without commands', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 50)] })
  expect(await h.sync.sync('srv', '/s/r', '')).toEqual({ kind: 'none' })
  const noTimeout = await unitSync(env, { activity: [at('mac', '/m/r', 50)], timeoutMs: undefined })
  expect(await noTimeout.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  await h.store.settings.setSyncOn(false)
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  expect(h.sent).toEqual([])
  expect(noTimeout.sent).toEqual([])
})

eachStore('a target that is newest, alone or tied with the other machine is left alone', async (env) => {
  const h = await unitSync(env, { activity: [at('srv', '/s/r', 90), at('mac', '/m/r', 50)] })
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  h.setActivity([at('srv', '/s/r', 90)])
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  h.setActivity([])
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  h.setActivity([at('mac', '/m/r', 90), at('srv', '/s/r', 90)])
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  expect(h.sent).toEqual([])
})

eachStore('the source is the newest other machine whatever the order of the activity list', async (env) => {
  const h = await unitSync(env, { activity: [at('srv', '/s/r', 10), at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => ({ work: work() })
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  expect(h.sent.map((s) => `${s.machine}:${s.name}`)).toEqual(['srv:localWork', 'mac:syncPrepare'])
})

eachStore('an offline source is kept with the unreachable notice and no commands', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)], online: ['srv'] })
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'kept', notices: [{ code: 'sync_unreachable', params: { machine: 'MacBook' } }] })
  expect(h.sent).toEqual([])
})

eachStore('a live session in the target folder keeps the local state without any command', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)], busy: ['srv:/s/r'] })
  const busy: SyncOutcome = { kind: 'kept', notices: [{ code: 'sync_busy' }] }
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual(busy)
  expect(await h.sync.sync('srv', '/s/r', REMOTE, 'remote')).toEqual(busy)
  expect(h.sent).toEqual([])
})

eachStore('a source with nothing new ends in none after localWork and syncPrepare only', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90), at('srv', '/s/r', 10)] })
  h.handlers['srv:localWork'] = () => work({ dirty: 2 })
  h.handlers['mac:syncPrepare'] = () => ({ work: work() })
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'none' })
  expect(h.sent.map((s) => `${s.machine}:${s.name}`)).toEqual(['srv:localWork', 'mac:syncPrepare'])
})

eachStore('a snapshot is pulled from the worktree of the source into the target path', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/Users/me/notes', 90), at('srv', '/srv/scherff', 10)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => ({
    work: work({
      dirty: 3,
      untracked: 2,
      branch: 'multi-machine',
      head: 'ac4ae97285c19b13201deb9b192d921316db3447',
      tree: 'a547db31280d14f095c760a23a7523d0b1e55fe6',
    }),
    snapshot: { sha: SNAPSHOT, ref: 'scherff/wip/mac/multi-machine' },
  })
  h.handlers['srv:syncApply'] = () => applied({ sha: SNAPSHOT, detached: true })
  expect(await h.sync.sync('srv', '/srv/scherff', REMOTE)).toEqual({
    kind: 'pulled',
    notices: [
      { code: 'sync_pulled_detached', params: { machine: 'MacBook', sha: 'abcdef1' } },
      { code: 'sync_changes', params: { count: 3, ref: 'scherff/wip/mac/multi-machine' } },
      { code: 'sync_untracked', params: { count: 2 } },
    ],
  })
  expect(h.sent[0]).toEqual({ machine: 'srv', name: 'localWork', args: { path: '/srv/scherff' } })
  expect(h.sent[1]).toEqual({ machine: 'mac', name: 'syncPrepare', args: { cwd: '/Users/me/notes' } })
  expect(h.sent[2]).toEqual({
    machine: 'srv',
    name: 'syncApply',
    args: { path: '/srv/scherff', target: { sha: SNAPSHOT, wip: true, branch: 'multi-machine', remoteUrl: REMOTE, refs: ['scherff/wip/mac/multi-machine'] } },
  })
  expect(await h.store.settings.lastGiven('github.com/o/r')).toEqual({ from: 'mac', to: 'srv', tree: 'a547db31280d14f095c760a23a7523d0b1e55fe6' })
})

eachStore('a resume passes its session id to localWork and syncApply on the target', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  h.handlers['srv:syncApply'] = () => applied({ sha: SNAPSHOT, detached: true })
  expect((await h.sync.sync('srv', '/s/wt', REMOTE, undefined, 'sess-1')).kind).toBe('pulled')
  expect(h.sent[0]?.args).toEqual({ path: '/s/wt', sessionId: 'sess-1' })
  expect(h.sent[2]?.args).toMatchObject({ path: '/s/wt', sessionId: 'sess-1' })
})

eachStore('a pushed branch is pulled without a snapshot, with the branch as ref and no change count', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work({ head: 'c00dbbc9dadfbe1e232e93a729dd4752fade0abf' })
  h.handlers['mac:syncPrepare'] = () => ({
    work: work({ head: 'beef123456000000000000000000000000000000', branch: 'feat', tree: 'e6c9da68beda1baa33e998a7f83f1323a3a5ecef' }),
  })
  h.handlers['srv:syncApply'] = () => applied({ branch: 'feat', sha: 'beef123456000000000000000000000000000000', detached: false })
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({
    kind: 'pulled',
    notices: [{ code: 'sync_pulled', params: { machine: 'MacBook', branch: 'feat', sha: 'beef123' } }],
  })
  expect(h.sent[2]?.args).toEqual({
    path: '/s/r',
    target: { sha: 'beef123456000000000000000000000000000000', wip: false, branch: 'feat', remoteUrl: REMOTE, refs: ['feat'] },
  })
})

eachStore('work on both sides asks first, local keeps and remote backs up before applying', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work({ dirty: 1, tree: '4402abb98f9559cbfb6d73029f928227b498069b' })
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  h.handlers['srv:syncApply'] = () => applied({ sha: SNAPSHOT, detached: true }, 'scherff/wip/srv/main')
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'choice', machine: 'MacBook' })
  expect(h.sent.some((s) => s.name === 'syncApply')).toBe(false)
  expect(await h.sync.sync('srv', '/s/r', REMOTE, 'local')).toEqual({ kind: 'none' })
  expect(h.sent.some((s) => s.name === 'syncApply')).toBe(false)
  expect(await h.sync.sync('srv', '/s/r', REMOTE, 'remote')).toEqual({
    kind: 'pulled',
    notices: [
      { code: 'sync_pulled_detached', params: { machine: 'MacBook', sha: 'abcdef1' } },
      { code: 'sync_changes', params: { count: 1, ref: WIP } },
      { code: 'sync_backed_up', params: { ref: 'scherff/wip/srv/main' } },
    ],
  })
  expect(h.sent.at(-1)?.args.backupFirst).toBe(true)
})

eachStore('unpushed commits on the target count as work', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work({ unpushed: true, head: '11f6ad8ec52a2984abaafd7c3b516503785c2072' })
  h.handlers['mac:syncPrepare'] = () => ({ work: work({ head: '95cb0bfd2977c761298d9624e4b4d4c72a39974a' }) })
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({ kind: 'choice', machine: 'MacBook' })
})

eachStore('returning to the machine whose state equals what it gave away does not ask and backs up', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90), at('srv', '/s/r', 10)] })
  const tree = 'b7b2fb7443bcfed3bac3d67aca009e4a523bd3e3'
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot({ dirty: 2, tree })
  h.handlers['srv:syncApply'] = () => applied({ sha: SNAPSHOT, detached: true })
  expect((await h.sync.sync('srv', '/s/r', REMOTE)).kind).toBe('pulled')
  h.setActivity([at('srv', '/s/r', 200), at('mac', '/m/r', 90)])
  const back = 'e7c95b4c28243c79cd41d964c2c889a4d29d25da'
  h.handlers['mac:localWork'] = () => work({ dirty: 2, tree })
  h.handlers['srv:syncPrepare'] = () => ({
    work: work({ dirty: 3, tree: back }),
    snapshot: { sha: 'd222222222000000000000000000000000000000', ref: 'scherff/wip/srv/main' },
  })
  h.handlers['mac:syncApply'] = () => applied({ sha: 'd222222222000000000000000000000000000000', detached: true }, 'scherff/wip/mac/main')
  expect((await h.sync.sync('mac', '/m/r', 'https://github.com/o/r')).kind).toBe('pulled')
  expect(h.sent.at(-1)).toEqual({
    machine: 'mac',
    name: 'syncApply',
    args: {
      path: '/m/r',
      target: {
        sha: 'd222222222000000000000000000000000000000',
        wip: true,
        branch: 'main',
        remoteUrl: 'https://github.com/o/r',
        refs: ['scherff/wip/srv/main'],
      },
      backupFirst: true,
    },
  })
  expect(await h.store.settings.lastGiven('github.com/o/r')).toEqual({ from: 'srv', to: 'mac', tree: back })
})

eachStore('a different local tree than the one given away still asks, and so does a recipient that is not the source', async (env) => {
  const h = await unitSync(env, { activity: [at('srv', '/s/r', 200)] })
  await h.store.settings.setLastGiven('github.com/o/r', { from: 'mac', to: 'srv', tree: 'b7b2fb7443bcfed3bac3d67aca009e4a523bd3e3' })
  h.handlers['mac:localWork'] = () => work({ dirty: 2, tree: 'a22fca6c3065d5684c7f16ed40b8c3b877a68a24' })
  h.handlers['srv:syncPrepare'] = () => ({
    work: work({ dirty: 3 }),
    snapshot: { sha: '4205714cdfe14ed9e3d030ddf7887781b964f510', ref: 'scherff/wip/srv/main' },
  })
  expect(await h.sync.sync('mac', '/m/r', REMOTE)).toEqual({ kind: 'choice', machine: 'Server' })
  await h.store.settings.setLastGiven('github.com/o/r', { from: 'mac', to: 'box', tree: 'b7b2fb7443bcfed3bac3d67aca009e4a523bd3e3' })
  h.handlers['mac:localWork'] = () => work({ dirty: 2, tree: 'b7b2fb7443bcfed3bac3d67aca009e4a523bd3e3' })
  expect(await h.sync.sync('mac', '/m/r', REMOTE)).toEqual({ kind: 'choice', machine: 'Server' })
})

eachStore('stored given entries without a recipient are ignored', async (env) => {
  const store = await env.open()
  await store.settings.set('lastGiven.github.com/o/r', JSON.stringify({ from: 'mac', tree: 'b7b2fb7443bcfed3bac3d67aca009e4a523bd3e3' }))
  await store.settings.set('lastGiven.github.com/o/s', JSON.stringify({ from: 'mac', to: 'srv', tree: 't' }))
  await store.settings.set('lastGiven.github.com/o/t', 'not json')
  expect(await store.settings.lastGiven('github.com/o/r')).toBeUndefined()
  expect(await store.settings.lastGiven('github.com/o/s')).toEqual({ from: 'mac', to: 'srv', tree: 't' })
  expect(await store.settings.lastGiven('github.com/o/t')).toBeUndefined()
  expect(await (await env.open()).settings.lastGiven('github.com/o/s')).toEqual({ from: 'mac', to: 'srv', tree: 't' })
})

eachStore('a timeout once the apply was sent waits for the apply and reports its result', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  let finish: (v: unknown) => void = () => undefined
  h.handlers['srv:syncApply'] = () => new Promise((resolve) => (finish = resolve))
  const pending = h.sync.sync('srv', '/s/r', REMOTE)
  let done = false
  void pending.then(() => (done = true))
  await until(() => h.sent.some((s) => s.name === 'syncApply'))
  h.clock.advance(20_000)
  await Bun.sleep(10)
  expect(done).toBe(false)
  finish(applied({ sha: SNAPSHOT, detached: true }))
  expect(await pending).toEqual({
    kind: 'pulled',
    notices: [
      { code: 'sync_pulled_detached', params: { machine: 'MacBook', sha: 'abcdef1' } },
      { code: 'sync_changes', params: { count: 1, ref: WIP } },
    ],
  })
})

eachStore('an apply that fails after the timeout is a failed sync', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  let fail: (e: Error) => void = () => undefined
  h.handlers['srv:syncApply'] = () => new Promise((_resolve, reject) => (fail = reject))
  const pending = h.sync.sync('srv', '/s/r', REMOTE)
  await until(() => h.sent.some((s) => s.name === 'syncApply'))
  h.clock.advance(20_000)
  fail(new Error('rpc timeout'))
  expect(await pending).toEqual({ kind: 'kept', notices: [{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'rpc timeout' } }] })
})

eachStore('concurrent calls for the same target and path join one run', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  let finish: (v: unknown) => void = () => undefined
  const prepared = new Promise((resolve) => (finish = resolve))
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => prepared
  h.handlers['srv:syncApply'] = () => applied({ sha: SNAPSHOT, detached: true })
  const a = h.sync.sync('srv', '/s/r', REMOTE)
  const b = h.sync.sync('srv', '/s/r', REMOTE)
  const other = h.sync.sync('srv', '/s/other', REMOTE)
  await until(() => h.sent.filter((s) => s.name === 'syncPrepare').length === 2)
  finish(pulledSnapshot())
  const [ra, rb] = await Promise.all([a, b, other])
  expect(ra).toEqual(rb)
  expect(ra.kind).toBe('pulled')
  expect(h.sent.filter((s) => s.args.path === '/s/r').map((s) => s.name)).toEqual(['localWork', 'syncApply'])
  expect(h.sent.filter((s) => s.args.path === '/s/other' && s.name === 'localWork')).toHaveLength(1)
  const again = h.sync.sync('srv', '/s/r', REMOTE)
  expect(again).not.toBe(a)
  await again
})

eachStore('credentials in a remote url never reach the stored notice', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => {
    throw new Error('fatal: unable to access https://me:ghp_secret@github.com/o/r.git')
  }
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({
    kind: 'kept',
    notices: [{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'fatal: unable to access https://me:***@github.com/o/r.git' } }],
  })
})

eachStore('a command error is kept with the first line of the reason and nothing is recorded as given', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => {
    throw new Error('git push failed: denied\nmore detail')
  }
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual({
    kind: 'kept',
    notices: [{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'git push failed: denied' } }],
  })
  const apply = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  apply.handlers['srv:localWork'] = () => work()
  apply.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  apply.handlers['srv:syncApply'] = () => {
    throw new AgentCommandError({ code: 'sync_work_changed', detail: 'local work changed during backup' })
  }
  expect(await apply.sync.sync('srv', '/s/r', REMOTE)).toEqual({
    kind: 'kept',
    notices: [{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'local work changed during backup' } }],
  })
  expect(await apply.store.settings.lastGiven('github.com/o/r')).toBeUndefined()
})

eachStore('a failed apply that already backed up local work names the backup, an unusable ref is not named', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work({ dirty: 1 })
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  h.handlers['srv:syncApply'] = () => {
    throw new AgentCommandError({
      code: 'handoff_checkout_failed',
      detail: 'git checkout failed: boom\nmore',
      params: { backup: 'scherff/wip/srv.backup/main-20261029120000' },
    })
  }
  expect(await h.sync.sync('srv', '/s/r', REMOTE, 'remote')).toEqual({
    kind: 'kept',
    notices: [
      { code: 'sync_failed', params: { machine: 'MacBook', reason: 'git checkout failed: boom' } },
      { code: 'sync_backed_up', params: { ref: 'scherff/wip/srv.backup/main-20261029120000' } },
    ],
  })
  h.handlers['srv:syncApply'] = () => {
    throw new AgentCommandError({ code: 'internal', detail: 'boom', params: { backup: 'refs/heads/main' } })
  }
  expect(await h.sync.sync('srv', '/s/r', REMOTE, 'remote')).toEqual({
    kind: 'kept',
    notices: [{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'boom' } }],
  })
})

const malformed: [string, unknown][] = [
  ['branch with colon', { work: work({ branch: 'a:b' }) }],
  ['branch with leading dash', { work: work({ branch: '-x' }) }],
  ['branch with leading plus', { work: work({ branch: '+x' }) }],
  ['branch with dots', { work: work({ branch: 'a/../b' }) }],
  ['branch with control char', { work: work({ branch: 'a\u001bb' }) }],
  ['long branch', { work: work({ branch: 'b'.repeat(201) }) }],
  ['short sha', { work: work({ head: 'abc' }) }],
  ['upper sha', { work: work({ head: 'A'.repeat(40) }) }],
  ['negative count', { work: work({ dirty: -1 }) }],
  ['fractional count', { work: work({ untracked: 1.5 }) }],
  ['snapshot outside wip', { work: work({ dirty: 1 }), snapshot: { sha: SHA_A, ref: 'main' } }],
  ['snapshot sha', { work: work({ dirty: 1 }), snapshot: { sha: 'zz', ref: WIP } }],
]

eachStore('malformed syncPrepare or localWork replies fail the sync before any apply', async (env) => {
  const store = await env.open()
  const invalid: SyncOutcome = { kind: 'kept', notices: [{ code: 'sync_failed', params: { machine: 'MacBook', reason: 'invalid reply' } }] }
  for (const [, reply] of malformed) {
    const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)], store })
    h.handlers['srv:localWork'] = () => work()
    h.handlers['mac:syncPrepare'] = () => reply
    expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual(invalid)
    expect(h.sent.some((x) => x.name === 'syncApply')).toBe(false)
  }
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)], store })
  h.handlers['srv:localWork'] = () => ({ dirty: '1', unpushed: false, untracked: 0 })
  h.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  expect(await h.sync.sync('srv', '/s/r', REMOTE)).toEqual(invalid)
  const bad = await unitSync(env, { activity: [at('mac', '/m/r', 90)], store })
  bad.handlers['srv:localWork'] = () => work()
  bad.handlers['mac:syncPrepare'] = () => pulledSnapshot()
  bad.handlers['srv:syncApply'] = () => ({ nothing: true })
  expect(await bad.sync.sync('srv', '/s/r', REMOTE)).toEqual(invalid)
})

eachStore('a timeout returns kept at the limit while a command is in flight and sends nothing more', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  let release: (v: unknown) => void = () => undefined
  h.handlers['mac:syncPrepare'] = () => new Promise((resolve) => (release = resolve))
  const pending = h.sync.sync('srv', '/s/r', REMOTE)
  await until(() => h.sent.some((s) => s.name === 'syncPrepare'))
  h.clock.advance(19_999)
  let done = false
  void pending.then(() => (done = true))
  await Bun.sleep(10)
  expect(done).toBe(false)
  h.clock.advance(1)
  expect(await pending).toEqual({ kind: 'kept', notices: [{ code: 'sync_timeout' }] })
  release(pulledSnapshot())
  await Bun.sleep(10)
  expect(h.sent.map((s) => s.name)).toEqual(['localWork', 'syncPrepare'])
  expect(h.clock.active()).toBe(0)
})

eachStore('a finished sync clears its timer', async (env) => {
  const h = await unitSync(env, { activity: [at('mac', '/m/r', 90)] })
  h.handlers['srv:localWork'] = () => work()
  h.handlers['mac:syncPrepare'] = () => ({ work: work() })
  await h.sync.sync('srv', '/s/r', REMOTE)
  expect(h.clock.active()).toBe(0)
})
