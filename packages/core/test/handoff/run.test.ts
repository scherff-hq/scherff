import { expect } from 'bun:test'
import { ACCOUNTS } from '../control/support'
import { OK } from '../../src/index'
import { manualClock } from '../input/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import type { World } from './support'
import { assistantLine, cleanState, dirtyState, failing, HEAD, REMOTE, SID, userLine, WIP_REF, WIP_SHA, world } from './support'

const STARTED = { code: 'handoff_started', params: { source: 'MacBook', target: 'Server' } }

const gitOf = (call: Record<string, unknown> | undefined): unknown => call?.git

eachStore('a clean idle session is checked on the target, stopped, flushed again, transferred and resumed in that order', async (env) => {
  const w = await world(env)
  expect(await w.act('confirm')).toEqual(OK)
  expect(w.order).toEqual(['mac:flush', 'mac:prepare', 'srv:check', 'mac:isHosted', 'mac:stop', 'mac:flush', 'srv:transfer', 'srv:resume'])
  expect(await w.codes()).toEqual([
    'handoff_started',
    'handoff_flushing',
    'handoff_checking',
    'handoff_stopping',
    'handoff_stopped',
    'handoff_transferring',
    'handoff_resuming',
    'handoff_continuing',
    'handoff_branchLine',
    'handoff_dropped',
  ])
  expect((await w.notices())[0]).toEqual(STARTED)
  const git = { branch: 'main', sha: HEAD, remoteUrl: REMOTE }
  expect(w.kinds('check')).toEqual([{ sessionId: SID, targetPath: '/s/r', git, check: true }])
  const transfer = w.kinds('transfer')[0]
  expect(transfer).toMatchObject({ sessionId: SID, targetPath: '/s/r', git: {}, lines: [userLine('hello'), assistantLine('done')] })
  const resume = w.kinds('resume')[0]
  expect(resume).toEqual({ sessionId: SID, targetPath: '/s/r', git, transferId: transfer?.transferId })
  expect(String(transfer?.transferId).length).toBeLessThanOrEqual(64)
})

eachStore('the receipt names the target and the branch and the progress is one message the receipt follows', async (env) => {
  const w = await world(env)
  await w.act('confirm')
  const messages = await w.messages()
  expect(messages).toHaveLength(2)
  expect(messages[0]?.blocks).toHaveLength(7)
  expect(messages[1]?.blocks).toEqual([
    { type: 'notice', code: 'handoff_continuing', params: { name: 'Server' } },
    { type: 'notice', code: 'handoff_branchLine', params: { branch: 'main', sha: HEAD.slice(0, 7) } },
    { type: 'notice', code: 'handoff_dropped', params: { count: 1 } },
  ])
  expect(messages.every((m) => m.author.kind === 'system')).toBe(true)
})

eachStore('after the receipt the conversation lives on the target and the source copy is stale', async (env) => {
  const w = await world(env)
  await w.act('confirm')
  const conversation = await w.r.store.conversations.get(w.conversation)
  expect(conversation).toMatchObject({ machineId: 'srv', cwd: '/s/r', sessionId: SID, status: 'open' })
  expect(w.r.directory.ownerOf(SID)).toBe('srv')
  const old = w.r.directory.get('t1@mac')
  expect(old === undefined ? false : w.r.directory.isStale(old)).toBe(true)
})

eachStore('dirty work goes to a WIP commit after the first target check and the second check runs before the source stops', async (env) => {
  const w = await world(env, { state: dirtyState })
  expect(await w.act('wip')).toEqual(OK)
  expect(w.order).toEqual([
    'mac:flush',
    'mac:prepare',
    'srv:check',
    'mac:isHosted',
    'mac:wip',
    'srv:check',
    'mac:stop',
    'mac:flush',
    'srv:transfer',
    'srv:resume',
  ])
  expect(w.r.commands('mac', 'handoffPrepare').map((c) => c.args)).toEqual([{ sessionId: SID }, { sessionId: SID, wip: true }])
  const wip = { sha: WIP_SHA, wip: true, remoteUrl: REMOTE }
  expect(w.kinds('check').map(gitOf)).toEqual([{ wip: true, remoteUrl: REMOTE }, wip])
  expect(gitOf(w.kinds('resume')[0])).toEqual(wip)
  const notices = await w.notices()
  expect(notices.filter((n) => n.code === 'handoff_wipPushed')).toEqual([{ code: 'handoff_wipPushed', params: { ref: WIP_REF } }])
  expect(notices.at(-2)).toEqual({ code: 'handoff_wipLine', params: { ref: WIP_REF } })
})

eachStore('the untracked WIP choice asks the source to include untracked files', async (env) => {
  const w = await world(env, { state: { ...cleanState, clean: false, untracked: ['n.ts'], untrackedCount: 1 } })
  expect(await w.act('wipUntracked')).toEqual(OK)
  expect(w.r.commands('mac', 'handoffPrepare').map((c) => c.args)).toEqual([{ sessionId: SID }, { sessionId: SID, wip: true, untracked: true }])
})

eachStore('plain hands off the pushed branch without a WIP commit', async (env) => {
  const w = await world(env, { state: dirtyState })
  expect(await w.act('plain')).toEqual(OK)
  expect(w.order).not.toContain('mac:wip')
  expect(gitOf(w.kinds('resume')[0])).toEqual({ branch: 'main', remoteUrl: REMOTE })
})

eachStore('a source without a repo moves the conversation only and the receipt says no code moved', async (env) => {
  const w = await world(env, { state: { repo: false }, receipt: { dropped: 0 } })
  expect(await w.act('confirm')).toEqual(OK)
  expect(gitOf(w.kinds('resume')[0])).toEqual({})
  expect((await w.notices()).slice(-2)).toEqual([{ code: 'handoff_continuing', params: { name: 'Server' } }, { code: 'handoff_noGit' }])
})

eachStore('a diverged target branch is reported with the detached commit and a backup is mentioned', async (env) => {
  const w = await world(env, { receipt: { backup: '/x/old.bak', git: { branch: 'main', sha: HEAD, detached: true } } })
  await w.act('confirm')
  expect((await w.notices()).slice(-4)).toEqual([
    { code: 'handoff_continuing', params: { name: 'Server' } },
    { code: 'handoff_diverged', params: { branch: 'main' } },
    { code: 'handoff_detachedLine', params: { sha: HEAD.slice(0, 7) } },
    { code: 'handoff_backup' },
  ])
})

eachStore('confirm after the source got new changes stops before anything is touched', async (env) => {
  const w = await world(env, { state: dirtyState })
  expect(await w.act('confirm')).toEqual(OK)
  expect(await w.codes()).toEqual(['handoff_started', 'handoff_flushing', 'handoff_failed', 'step_prepare', 'handoff_changedSince', 'handoff_untouched'])
  expect(w.order).toEqual(['mac:flush', 'mac:prepare'])
})

const refusals: [string, Record<string, string> | undefined][] = [
  ['handoff_no_commit', { sha: HEAD }],
  ['handoff_fetch_failed', undefined],
  ['handoff_dirty_target', undefined],
  ['handoff_no_repo', { path: '/s/r' }],
  ['handoff_no_dir', { path: '/s/r' }],
  ['handoff_no_branch', { branch: 'main' }],
]

for (const [code, params] of refusals) {
  eachStore(`${code} on the target is reported before the source session is touched`, async (env) => {
    const w = await world(env, {
      receive: (kind) => {
        if (kind === 'check') failing(code, params)
        return undefined
      },
    })
    expect(await w.act('confirm')).toEqual(OK)
    const notices = await w.notices()
    expect(notices.slice(-4)).toEqual([
      { code: 'handoff_failed' },
      { code: 'step_check' },
      params === undefined ? { code } : { code, params },
      { code: 'handoff_untouched' },
    ])
    expect(w.order).toEqual(['mac:flush', 'mac:prepare', 'srv:check'])
    expect(w.r.directory.ownerOf(SID)).toBe('mac')
    expect(await w.r.store.conversations.get(w.conversation)).toMatchObject({ machineId: 'mac' })
  })
}

eachStore('a WIP commit the target cannot fetch is refused after the push and before the source stops', async (env) => {
  let checks = 0
  const w = await world(env, {
    state: dirtyState,
    receive: (kind) => {
      if (kind === 'check') {
        checks += 1
        if (checks === 2) failing('handoff_no_commit', { sha: WIP_SHA })
      }
      return undefined
    },
  })
  await w.act('wip')
  expect(w.order).toEqual(['mac:flush', 'mac:prepare', 'srv:check', 'mac:isHosted', 'mac:wip', 'srv:check'])
  expect((await w.notices()).slice(-3)).toEqual([
    { code: 'step_check' },
    { code: 'handoff_no_commit', params: { sha: WIP_SHA } },
    { code: 'handoff_untouched' },
  ])
})

eachStore('a resume failure after the stop names the checked out ref and says the source was closed', async (env) => {
  const w = await world(env, {
    receive: (kind) => {
      if (kind === 'resume') failing('handoff_resume_failed', { branch: 'main', sha: HEAD, detached: 0 })
      return undefined
    },
  })
  await w.act('confirm')
  expect((await w.notices()).slice(-5)).toEqual([
    { code: 'handoff_resuming' },
    { code: 'handoff_failed' },
    { code: 'step_resume' },
    { code: 'handoff_resume_failed', params: { branch: 'main', sha: HEAD, detached: 0 } },
    { code: 'handoff_sourceStopped' },
  ])
  expect(w.r.directory.ownerOf(SID)).toBe('mac')
  expect(await w.messages()).toHaveLength(1)
})

eachStore('a session in a plain terminal is never stopped and the user is asked to close it and tap again', async (env) => {
  const w = await world(env, { macHandlers: { isHosted: () => ({ hosted: false }) } })
  expect(await w.act('confirm')).toEqual(OK)
  expect(w.order).toEqual(['mac:flush', 'mac:prepare', 'srv:check'])
  const last = (await w.messages()).at(-1)
  expect(last?.blocks).toEqual([{ type: 'notice', code: 'close_in_terminal' }])
  expect(last?.actions.flat()).toHaveLength(1)
  expect(last?.actions[0]?.[0]?.label).toEqual({ code: 'handoff_button', params: { name: 'Server' } })
  expect(last?.actions[0]?.[0]?.action).toEqual({ type: 'session.handoff', conversationId: w.conversation, target: 'srv', mode: 'confirm' })
  expect((await w.codes()).slice(-3, -1)).toEqual(['handoff_checking', 'handoff_untouched'])
})

eachStore('a session that became busy after the offer is not stopped', async (env) => {
  const holder: { w?: World } = {}
  const w = await world(env, {
    macHandlers: {
      isHosted: () => {
        holder.w?.r.directory.markBusy('t1@mac')
        return { hosted: true }
      },
    },
  })
  holder.w = w
  await w.act('confirm')
  expect((await w.notices()).slice(-4)).toEqual([{ code: 'handoff_failed' }, { code: 'step_stop' }, { code: 'session_busy' }, { code: 'handoff_untouched' }])
  expect(w.order).not.toContain('mac:stop')
})

eachStore('an incomplete flush during the run stops before anything is touched', async (env) => {
  const w = await world(env, { flushOffset: 3 })
  await w.act('confirm')
  expect(await w.codes()).toEqual(['handoff_started', 'handoff_flushing', 'handoff_failed', 'step_flush', 'handoff_flushFailed', 'handoff_untouched'])
  expect(w.order).toEqual(['mac:flush'])
})

eachStore('a source that went offline between the offer and the tap is reported and nothing runs', async (env) => {
  const w = await world(env)
  await w.dropMac()
  await w.act('confirm')
  expect(await w.codes()).toEqual(['handoff_started', 'handoff_failed', 'step_prepare', 'handoff_sourceGone', 'handoff_untouched'])
  expect(w.received).toEqual([])
})

eachStore('an offline source opens from the hub copy with the branch it last reported and never talks to the source', async (env) => {
  const w = await world(env)
  await w.dropMac()
  const before = w.macCommands().length
  expect(await w.act('offline')).toEqual(OK)
  expect(await w.codes()).toEqual([
    'handoff_started',
    'handoff_checking',
    'handoff_transferring',
    'handoff_resuming',
    'handoff_continuing',
    'handoff_branchLine',
    'handoff_dropped',
  ])
  expect(w.received.map((c) => c.kind)).toEqual(['check', 'transfer', 'resume'])
  expect(gitOf(w.kinds('check')[0])).toEqual({ branch: 'main', remoteUrl: REMOTE })
  expect(w.kinds('transfer')[0]).toMatchObject({ lines: [userLine('hello'), assistantLine('done')] })
  expect(w.macCommands()).toHaveLength(before)
  expect(w.r.directory.ownerOf(SID)).toBe('srv')
})

eachStore('the resume on the target carries the conversation title as the pane name', async (env) => {
  const w = await world(env, { session: { name: 'plan 2' } })
  expect(await w.act('confirm')).toEqual(OK)
  expect(w.kinds('resume')[0]).toMatchObject({ name: 'plan 2' })
})

eachStore('a provisional folder title is not sent as a pane name', async (env) => {
  const w = await world(env)
  expect(await w.act('confirm')).toEqual(OK)
  expect(w.kinds('resume')[0]).not.toHaveProperty('name')
})

eachStore('an offline source with an unknown branch says so and uses the code on the target as it is', async (env) => {
  const w = await world(env, { noBranch: true })
  await w.dropMac()
  await w.act('offline')
  expect((await w.codes()).slice(0, 3)).toEqual(['handoff_started', 'handoff_unknownBranch', 'handoff_checking'])
  expect(gitOf(w.kinds('check')[0])).toEqual({})
})

eachStore('the offline check failing on the target stops before the copy is sent', async (env) => {
  const w = await world(env, {
    receive: (kind) => {
      if (kind === 'check') failing('handoff_dirty_target')
      return undefined
    },
  })
  await w.dropMac()
  await w.act('offline')
  expect(w.received.map((c) => c.kind)).toEqual(['check'])
  expect((await w.notices()).slice(-3)).toEqual([{ code: 'step_check' }, { code: 'handoff_dirty_target' }, { code: 'handoff_untouched' }])
})

eachStore('the offline mode is stale while the source is online because the live session would never be stopped', async (env) => {
  const w = await world(env)
  expect(await w.act('offline')).toEqual({ ok: false, code: 'action_stale' })
  expect(w.order).toEqual([])
  expect(await w.messages()).toEqual([])
})

eachStore('an offline run without a hub copy reports the missing copy at the transfer step', async (env) => {
  const w = await world(env, { copy: null })
  await w.dropMac()
  await w.act('offline')
  expect((await w.codes()).slice(-4)).toEqual(['handoff_failed', 'step_transfer', 'handoff_noCopy', 'handoff_untouched'])
})

eachStore('a target with several accounts asks which one before anything runs and the pick travels to the resume', async (env) => {
  const w = await world(env, { srvAccounts: ACCOUNTS })
  expect(await w.act('confirm')).toEqual(OK)
  expect(w.order).toEqual([])
  const last = (await w.messages()).at(-1)
  expect(last?.blocks).toEqual([{ type: 'notice', code: 'switch_pick' }])
  expect(last?.actions.map((row) => row[0]?.label)).toEqual([{ text: 'me@x' }, { text: 'work@x' }])
  const work = last?.actions[1]?.[0]?.action
  expect(work).toEqual({ type: 'session.handoff', conversationId: w.conversation, target: 'srv', mode: 'confirm', accountId: 'ab12cd34' })
  expect(work === undefined ? undefined : await w.r.act(work)).toEqual(OK)
  expect(w.kinds('resume')[0]).toMatchObject({ accountId: 'ab12cd34' })
})

eachStore('an account the target does not have is stale', async (env) => {
  const w = await world(env)
  expect(await w.act('confirm', { accountId: 'nope' })).toEqual({ ok: false, code: 'action_stale' })
  expect(w.order).toEqual([])
})

eachStore('only one handoff runs per session and the guard is released afterwards', async (env) => {
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const w = await world(env, {
    receive: async (kind) => {
      if (kind === 'check') await gate
      return undefined
    },
  })
  const first = w.act('confirm')
  await until(() => w.order.includes('srv:check'))
  expect(await w.act('confirm')).toEqual({ ok: false, code: 'handoff_running' })
  expect(await w.act()).toEqual({ ok: false, code: 'handoff_running' })
  release()
  expect(await first).toEqual(OK)
  expect(w.order.filter((x) => x === 'mac:stop')).toHaveLength(1)
})

eachStore('two taps landing together start exactly one handoff', async (env) => {
  const w = await world(env)
  const results = await Promise.all([w.act('confirm'), w.act('confirm')])
  expect(results.filter((x) => x.ok)).toHaveLength(1)
  expect(results.filter((x) => !x.ok)).toEqual([{ ok: false, code: 'handoff_running' }])
  expect(w.order.filter((x) => x === 'mac:stop')).toHaveLength(1)
  expect(w.kinds('resume')).toHaveLength(1)
})

eachStore('the guard is released after a failed run so the user can tap again', async (env) => {
  let fail = true
  const w = await world(env, {
    receive: (kind) => {
      if (kind === 'check' && fail) failing('handoff_dirty_target')
      return undefined
    },
  })
  await w.act('confirm')
  fail = false
  expect(await w.act('confirm')).toEqual(OK)
  expect(w.r.directory.ownerOf(SID)).toBe('srv')
})

eachStore('a long copy is sent in chunks of at most 2000 lines under one transfer id', async (env) => {
  const lines = Array.from({ length: 2500 }, (_, i) => assistantLine(String(i)))
  const w = await world(env, { copy: lines })
  await w.act('confirm')
  const transfers = w.kinds('transfer')
  expect(transfers.map((t) => (t.lines as string[]).length)).toEqual([2000, 500])
  expect(new Set(transfers.map((t) => t.transferId)).size).toBe(1)
  expect(transfers.flatMap((t) => t.lines as string[])).toEqual(lines)
  expect(w.kinds('resume')[0]?.transferId).toBe(transfers[0]?.transferId)
  expect('lines' in (w.kinds('resume')[0] ?? {})).toBe(false)
})

eachStore('large lines are chunked by the byte budget as well', async (env) => {
  const big = (n: number): string => JSON.stringify({ type: 'assistant', n, text: 'x'.repeat(400_000) })
  const lines = [big(1), big(2), big(3)]
  const w = await world(env, { copy: lines })
  await w.act('confirm')
  expect(w.kinds('transfer').map((t) => (t.lines as string[]).length)).toEqual([2, 1])
})

eachStore('a stop that never ends the source session is reported after the wait and the source stays owner', async (env) => {
  const clock = manualClock()
  const holder: { w?: World } = {}
  const w = await world(env, {
    clock,
    macHandlers: {
      stop: () => {
        holder.w?.order.push('mac:stop')
        return undefined
      },
    },
  })
  holder.w = w
  const result = w.act('confirm')
  let done = false
  void result.then(() => {
    done = true
  })
  await until(() => {
    clock.advance(1_000)
    return done
  })
  expect(await result).toEqual({ ok: true })
  expect((await w.notices()).slice(-4)).toEqual([{ code: 'handoff_failed' }, { code: 'step_stop' }, { code: 'stop_failed' }, { code: 'handoff_untouched' }])
  expect(w.received.map((c) => c.kind)).toEqual(['check'])
  expect(w.r.directory.ownerOf(SID)).toBe('mac')
})

eachStore('the confirm button of the offer starts the run and the conversation keeps its id', async (env) => {
  const w = await world(env)
  await w.act()
  expect(await w.press('handoff_confirmYes')).toEqual(OK)
  expect(w.order.at(-1)).toBe('srv:resume')
  expect((await w.r.store.conversations.get(w.conversation))?.machineId).toBe('srv')
  expect((await w.codes())[0]).toBe('handoff_confirm')
})
