import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { CoreEvent } from '@scherff/sdk'
import { TERM_IDLE_MS } from '../../src/index'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { CLAUDE_PROVIDER } from '../support/ws'
import { defaults, inputRig, manualClock } from './support'
import type { InputRig, ManualClock } from './support'
import type { StoreEnv } from '../support/stores'

const opened = { cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'S' }

async function started(env: StoreEnv, over = {}, handlers = {}): Promise<{ r: InputRig; clock: ManualClock; events: CoreEvent[] }> {
  const clock = manualClock(env.clock.now())
  const r = await inputRig(env, { clock })
  await r.start('mac', [snap('t1', { sessionId: SID_A, ...over })], handlers)
  const events: CoreEvent[] = []
  r.bus.subscribe(await r.store.events.last(), (e) => {
    events.push(e)
  })
  return { r, clock, events }
}

const open = (r: InputRig) => r.input.term.open(r.conversation('t1@mac'))

const termEvents = (events: CoreEvent[]) => events.filter((e) => e.type.startsWith('term.'))

eachStore('open registers a stream on the machine of the session and returns its view', async (env) => {
  const { r } = await started(env)
  const result = await open(r)
  if (!('streamId' in result)) throw new Error('open refused')
  const { streamId, ...view } = result
  expect(view).toEqual(opened)
  expect(r.commands('mac', 'termOpen')).toEqual([{ name: 'termOpen', args: { tag: 't1', streamId } }])
  expect(r.input.term.size).toBe(1)
})

eachStore('failures map to a code and leave no stream behind', async (env) => {
  const outside = await started(env, {}, { termOpen: () => ({ noPane: true }) })
  expect(await open(outside.r)).toEqual({ ok: false, code: 'terminal_no_pane' })
  expect(outside.r.input.term.size).toBe(0)
  const unknown = await started(
    env,
    {},
    {
      termOpen: () => {
        throw new AgentCommandError({ code: 'unknown_command' })
      },
    },
  )
  expect(await open(unknown.r)).toEqual({ ok: false, code: 'not_supported' })
  const broken = await started(
    env,
    {},
    {
      termOpen: () => {
        throw new Error('boom')
      },
    },
  )
  expect(await open(broken.r)).toEqual({ ok: false, code: 'terminal_failed' })
  expect(broken.r.input.term.size).toBe(0)
})

eachStore('a provider without the terminal capability and a closed session are refused', async (env) => {
  const other = await started(env, { provider: 'unknown-provider' })
  expect(await open(other.r)).toEqual({ ok: false, code: 'not_supported', params: { provider: 'unknown-provider' } })
  const ended = await started(env)
  ended.r.session('t1@mac').connected = false
  ended.r.session('t1@mac').status = 'ended'
  expect(await open(ended.r)).toEqual({ ok: false, code: 'session_ended' })
  expect(await ended.r.input.term.open('01JZZZZZZZZZZZZZZZZZZZZZZZ')).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('agent output of the right machine becomes events and is never stored', async (env) => {
  const { r, events } = await started(env)
  const srv = await r.start('srv', [snap('t9', { sessionId: SID_B })])
  const result = await open(r)
  if (!('streamId' in result)) throw new Error('open refused')
  const { streamId } = result
  r.agents.mac?.send({ type: 'termData', streamId, data: 'hi' })
  srv.send({ type: 'termData', streamId, data: 'spoofed' })
  r.agents.mac?.send({ type: 'termData', streamId: 'other', data: 'unknown' })
  r.agents.mac?.send({ type: 'termReset', streamId, cols: 100, rows: 30, cursorX: 0, cursorY: 1, snapshot: 'X' })
  await until(() => termEvents(events).length === 2)
  expect(termEvents(events).map((e) => ({ ...e, seq: 0, at: 0 }))).toEqual([
    { type: 'term.data', streamId, data: 'hi', seq: 0, at: 0 },
    { type: 'term.reset', streamId, view: { cols: 100, rows: 30, cursorX: 0, cursorY: 1, snapshot: 'X' }, seq: 0, at: 0 },
  ])
  r.agents.mac?.send({ type: 'termEnd', streamId })
  await until(() => termEvents(events).length === 3)
  expect(termEvents(events).at(-1)?.type).toBe('term.end')
  expect(r.input.term.size).toBe(0)
  const stored = await r.store.events.after(0, 1000)
  expect(stored.filter((e) => e.type.startsWith('term.'))).toEqual([])
})

eachStore('input is translated to raw terminal data and goes to the machine of the stream', async (env) => {
  const { r } = await started(env)
  const result = await open(r)
  if (!('streamId' in result)) throw new Error('open refused')
  const { streamId } = result
  const term = r.input.term
  expect(await term.input(streamId, { run: 'ls' })).toEqual({ ok: true })
  expect(await term.input(streamId, { typed: 'ab', keys: ['Up', 'Enter', 'Escape', 'Tab', 'BSpace', 'Down'] })).toEqual({ ok: true })
  expect(await term.input(streamId, { screen: true })).toEqual({ ok: true })
  expect(r.commands('mac', 'termInput').map((c) => c.args)).toEqual([
    { streamId, data: 'ls\r' },
    { streamId, data: 'ab\x1b[A\r\x1b\t\x7f\x1b[B' },
  ])
  expect(await term.input('nope', { run: 'x' })).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('a stream without activity for 60 s is closed on the agent, a ping or input keeps it alive', async (env) => {
  const { r, clock, events } = await started(env)
  const a = await open(r)
  const b = await open(r)
  if (!('streamId' in a) || !('streamId' in b)) throw new Error('open refused')
  clock.advance(TERM_IDLE_MS - 1000)
  expect(r.input.term.ping(b.streamId)).toBe(true)
  clock.advance(1000)
  await until(() => r.commands('mac', 'termClose').length === 1)
  expect(r.commands('mac', 'termClose')[0]?.args).toEqual({ streamId: a.streamId })
  await until(() => termEvents(events).length === 1)
  expect(termEvents(events)[0]).toMatchObject({ type: 'term.end', streamId: a.streamId })
  expect(r.input.term.size).toBe(1)
  expect(r.input.term.ping(a.streamId)).toBe(false)
  await r.input.term.input(b.streamId, { typed: 'x' })
  clock.advance(TERM_IDLE_MS - 1000)
  expect(r.input.term.size).toBe(1)
  clock.advance(1000)
  await until(() => r.input.term.size === 0)
})

eachStore('close and closeAll tell the agent once, and a gone machine ends its streams', async (env) => {
  const { r, events } = await started(env)
  await r.start('srv', [snap('t9', { sessionId: SID_B })])
  const a = await open(r)
  const second = await open(r)
  const other = await r.input.term.open(r.conversation('t9@srv'))
  if (!('streamId' in a) || !('streamId' in second) || !('streamId' in other)) throw new Error('open refused')
  await r.input.term.close(a.streamId)
  await r.input.term.close(a.streamId)
  expect(r.commands('mac', 'termClose')).toHaveLength(1)
  r.agents.srv?.side.close()
  await until(() => termEvents(events).length === 1)
  expect(termEvents(events)[0]).toMatchObject({ type: 'term.end', streamId: other.streamId })
  expect(r.input.term.size).toBe(1)
  await r.input.term.closeAll()
  expect(r.commands('mac', 'termClose').map((c) => c.args.streamId)).toEqual([a.streamId, second.streamId])
  expect(r.input.term.size).toBe(0)
})

const GEMINI_ACTIVITY = (activity: boolean | undefined) => ({
  id: 'gemini',
  label: 'Gemini',
  capabilities: { ...CLAUDE_PROVIDER.capabilities, terminal: false, ...(activity === undefined ? {} : { activity }) },
})

async function activityRig(env: StoreEnv, activity: boolean | undefined, handlers = {}): Promise<InputRig> {
  const r = await inputRig(env)
  const sessions = [snap('g1', { sessionId: SID_A, provider: 'gemini' })]
  r.connect('mac', sessions, { providers: [CLAUDE_PROVIDER, GEMINI_ACTIVITY(activity)] }, { ...defaults, ...handlers })
  await until(() => r.directory.get('g1@mac')?.conversationId !== undefined)
  return r
}

eachStore('a provider with the activity capability opens a read-only stream and the hub refuses its input but keeps pings', async (env) => {
  const r = await activityRig(env, true, { termOpen: () => ({ ...opened, readOnly: true }) })
  const result = await r.input.term.open(r.conversation('g1@mac'))
  if (!('streamId' in result)) throw new Error('open refused')
  expect(result.readOnly).toBe(true)
  expect(await r.input.term.input(result.streamId, { typed: 'x' })).toEqual({ ok: false, code: 'not_supported' })
  expect(await r.input.term.input(result.streamId, { keys: ['Enter'] })).toEqual({ ok: false, code: 'not_supported' })
  expect(await r.input.term.input(result.streamId, { keys: [] })).toEqual({ ok: true })
  expect(r.commands('mac', 'termInput')).toEqual([])
})

eachStore('a provider that declares neither terminal nor activity is refused, and an old agent without the field is too', async (env) => {
  const none = await activityRig(env, false)
  expect(await none.input.term.open(none.conversation('g1@mac'))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'gemini' } })
  const old = await activityRig(env, undefined)
  expect(await old.input.term.open(old.conversation('g1@mac'))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'gemini' } })
})
