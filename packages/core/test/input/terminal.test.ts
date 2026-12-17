import { expect } from 'bun:test'
import type { Action } from '@scherff/sdk'
import { until } from '../support/helpers'
import { SID_A } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { inputRig } from './support'
import type { InputRig } from './support'
import type { StoreEnv } from '../support/stores'

const started = async (env: StoreEnv, over = {}, handlers = {}): Promise<InputRig> => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, pane: '%1', ...over })], handlers)
  return r
}

const terminal = (r: InputRig, input: Record<string, unknown>) => {
  const action = { type: 'session.terminal', conversationId: r.conversation('t1@mac'), ...input } as Extract<Action, { type: 'session.terminal' }>
  return r.input.actions['session.terminal']?.(action)
}

const compact = (r: InputRig) => r.input.actions['session.compact']?.({ type: 'session.compact', conversationId: r.conversation('t1@mac') })

eachStore('terminal run types the line as bash input on an idle session and reports it sent', async (env) => {
  const r = await started(env)
  expect(await terminal(r, { run: 'ls -la' })).toEqual({ ok: true })
  expect(r.commands('mac', 'terminal')).toEqual([{ name: 'terminal', args: { tag: 't1', type: 'ls -la' } }])
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'terminal_sent', params: { text: 'ls -la' } }])
})

eachStore('typed text and keys are sent raw, with the screen returned as a screen block', async (env) => {
  const r = await started(env)
  expect(await terminal(r, { typed: 'abc', keys: ['Up', 'Enter'], screen: true })).toEqual({ ok: true })
  expect(r.commands('mac', 'terminal')[0]?.args).toEqual({ tag: 't1', text: 'abc', keys: ['Up', 'Enter'], screen: true })
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'screen', text: 'screen text' }])
})

eachStore('an empty screen is reported as empty', async (env) => {
  const r = await started(env, {}, { terminal: () => ({ ok: true, screen: '  \n' }) })
  await terminal(r, { screen: true })
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'terminal_empty' }])
})

eachStore('a busy session or a multi-line line is refused without touching the terminal', async (env) => {
  const r = await started(env, { status: 'busy' })
  expect(await terminal(r, { run: 'ls' })).toEqual({ ok: false, code: 'terminal_busy' })
  expect(await terminal(r, { typed: 'a\nb' })).toEqual({ ok: false, code: 'terminal_one_line' })
  expect(await terminal(r, { typed: 'a\u202eb' })).toEqual({ ok: false, code: 'terminal_one_line' })
  expect(await terminal(r, { typed: 'a\x1bb' })).toEqual({ ok: false, code: 'terminal_one_line' })
  expect(await terminal(r, { screen: true })).toEqual({ ok: true })
  expect(r.commands('mac', 'terminal')).toHaveLength(1)
})

eachStore('a session outside tmux, a failed write and an offline machine are reported', async (env) => {
  const outside = await started(env, {}, { terminal: () => ({ noPane: true }) })
  expect(await terminal(outside, { run: 'ls' })).toEqual({ ok: false, code: 'terminal_no_pane' })
  const failed = await started(env, {}, { terminal: () => ({ ok: false }) })
  expect(await terminal(failed, { run: 'ls' })).toEqual({ ok: false, code: 'terminal_failed' })
  const offline = await started(env)
  offline.agents.mac?.side.close()
  await until(() => !offline.links.isOnline('mac'))
  offline.session('t1@mac').connected = true
  offline.session('t1@mac').status = 'idle'
  expect(await terminal(offline, { run: 'ls' })).toEqual({ ok: false, code: 'offline' })
})

eachStore('terminal and compact without the capability answer not_supported and touch nothing', async (env) => {
  const r = await started(env, { provider: 'unknown-provider' })
  expect(await terminal(r, { run: 'ls' })).toEqual({ ok: false, code: 'not_supported', params: { provider: 'unknown-provider' } })
  expect(await compact(r)).toEqual({ ok: false, code: 'not_supported', params: { provider: 'unknown-provider' } })
  expect(r.commands('mac', 'terminal')).toEqual([])
})

eachStore('compact types /compact on an idle session, marks it busy and posts the notice', async (env) => {
  const r = await started(env)
  expect(await compact(r)).toEqual({ ok: true })
  expect(r.commands('mac', 'terminal')).toEqual([{ name: 'terminal', args: { tag: 't1', type: '/compact' } }])
  expect(r.session('t1@mac').status).toBe('busy')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'compact_sent', params: { provider: 'Claude' } }])
})

eachStore('compact on a busy session, outside tmux or with a failed write answers the matching code', async (env) => {
  const busy = await started(env, { status: 'busy' })
  expect(await compact(busy)).toEqual({ ok: false, code: 'compact_busy' })
  const outside = await started(env, {}, { terminal: () => ({ noPane: true }) })
  expect(await compact(outside)).toEqual({ ok: false, code: 'compact_no_pane' })
  const failed = await started(env, {}, { terminal: () => ({ ok: false }) })
  expect(await compact(failed)).toEqual({ ok: false, code: 'compact_failed' })
  expect(failed.session('t1@mac').status).toBe('idle')
})

eachStore('close asks first, then closes on confirmation and says so once', async (env) => {
  const r = await started(env)
  const id = r.conversation('t1@mac')
  const close = r.input.actions['session.close']
  expect(await close?.({ type: 'session.close', conversationId: id, confirm: false })).toEqual({ ok: true })
  const ask = (await r.all('t1@mac')).at(-1)
  expect(ask?.blocks).toEqual([{ type: 'notice', code: 'close_confirm' }])
  const yes = ask?.actions.flat()[0]
  expect(yes?.label).toEqual({ code: 'button_close' })
  expect(yes?.action).toEqual({ type: 'session.close', conversationId: id, confirm: true })
  expect(r.commands('mac', 'close')).toEqual([])
  expect(await close?.({ type: 'session.close', conversationId: id, confirm: true })).toEqual({ ok: true })
  expect(r.commands('mac', 'close')).toEqual([{ name: 'close', args: { tag: 't1', pane: '%1' } }])
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'closed_by_user' }])
})

eachStore('a busy session gets the busy wording and a session outside the Scherff tmux is told to close from the terminal', async (env) => {
  const busy = await started(env, { status: 'busy' })
  await busy.input.actions['session.close']?.({ type: 'session.close', conversationId: busy.conversation('t1@mac'), confirm: false })
  expect((await busy.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'close_confirm_busy' }])
  const outside = await started(env, {}, { close: () => ({ closed: false }) })
  const before = (await outside.all('t1@mac')).length
  expect(await outside.input.actions['session.close']?.({ type: 'session.close', conversationId: outside.conversation('t1@mac'), confirm: true })).toEqual({
    ok: false,
    code: 'not_scherff',
  })
  expect(await outside.all('t1@mac')).toHaveLength(before)
})

eachStore('close of a session that already ended is refused', async (env) => {
  const r = await started(env)
  r.session('t1@mac').connected = false
  r.session('t1@mac').status = 'ended'
  expect(await r.input.actions['session.close']?.({ type: 'session.close', conversationId: r.conversation('t1@mac'), confirm: true })).toEqual({
    ok: false,
    code: 'session_ended',
  })
})

eachStore('subagents posts the snapshot, stopped when the session is idle, and an empty one when the agent has none', async (env) => {
  const snapshot = { now: 400_000, runningCount: 1, finishedCount: 0, running: [{ description: 'Sweep', startedAt: 0, lastActivityAt: 0 }], finished: [] }
  const r = await started(env, {}, { subagents: () => snapshot })
  const subagents = r.input.actions['session.subagents']
  const id = r.conversation('t1@mac')
  expect(await subagents?.({ type: 'session.subagents', conversationId: id })).toEqual({ ok: true })
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'subagents', snapshot, stopped: true }])
  r.session('t1@mac').status = 'busy'
  await subagents?.({ type: 'session.subagents', conversationId: id })
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'subagents', snapshot, stopped: false }])
  const none = await started(env)
  await none.input.actions['session.subagents']?.({ type: 'session.subagents', conversationId: none.conversation('t1@mac') })
  expect((await none.all('t1@mac')).at(-1)?.blocks).toEqual([
    { type: 'subagents', snapshot: { now: env.clock.now(), runningCount: 0, finishedCount: 0, running: [], finished: [] }, stopped: true },
  ])
})

eachStore('a quiet subagents request returns the snapshot and posts nothing to the chat', async (env) => {
  const snapshot = { now: 400_000, runningCount: 1, finishedCount: 0, running: [{ description: 'Sweep', startedAt: 0, lastActivityAt: 0 }], finished: [] }
  const r = await started(env, {}, { subagents: () => snapshot })
  const before = (await r.all('t1@mac')).length
  const reply = await r.input.actions['session.subagents']?.({ type: 'session.subagents', conversationId: r.conversation('t1@mac'), quiet: true })
  expect(reply).toEqual({ ok: true, subagents: snapshot })
  expect((await r.all('t1@mac')).length).toBe(before)
})

const counting = (): (() => { ok: boolean; screen: string }) => {
  let n = 0
  return () => ({ ok: true, screen: `screen ${String(++n)}` })
}

eachStore('a screen request naming an earlier screen message updates that message instead of adding one', async (env) => {
  const r = await started(env, {}, { terminal: counting() })
  await terminal(r, { screen: true })
  const first = (await r.all('t1@mac')).at(-1)
  if (first === undefined) throw new Error('no screen message')
  const count = (await r.all('t1@mac')).length
  expect(await terminal(r, { keys: ['Down'], screen: true, replaceMessageId: first.id })).toEqual({ ok: true })
  const after = await r.all('t1@mac')
  expect(after).toHaveLength(count)
  expect(after.find((m) => m.id === first.id)?.blocks).toEqual([{ type: 'screen', text: 'screen 2' }])
})

eachStore('a replaceMessageId that is not a screen message of this conversation falls back to a new message', async (env) => {
  const r = await started(env, {}, { terminal: counting() })
  await r.send('t1@mac', 'hello')
  const note = (await r.all('t1@mac')).at(-1)
  if (note === undefined) throw new Error('no note')
  const before = (await r.all('t1@mac')).length
  expect(await terminal(r, { screen: true, replaceMessageId: note.id })).toEqual({ ok: true })
  const after = await r.all('t1@mac')
  expect(after).toHaveLength(before + 1)
  expect(after.find((m) => m.id === note.id)?.blocks).toEqual(note.blocks)
  expect(await terminal(r, { screen: true, replaceMessageId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).toEqual({ ok: true })
  expect(await r.all('t1@mac')).toHaveLength(before + 2)
})
