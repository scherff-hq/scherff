import { expect } from 'bun:test'
import type { HookEvent } from '@scherff/protocol'
import { IdleReaper } from '../../src/index'
import { SID_A } from '../support/sessions'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { snap } from '../flow/support'
import { inputRig } from './support'
import type { InputRig } from './support'

const PAYMENT = { error: 'unknown', last_assistant_message: 'API Error: 402 prepayment credits are depleted' }
const TOO_LONG = { error: 'invalid_request', last_assistant_message: 'Prompt is too long' }
const LIMIT = { error: 'rate_limit', last_assistant_message: "You've hit your limit" }

const busy = async (env: StoreEnv): Promise<InputRig> => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  await r.send('t1@mac', 'waiting')
  return r
}

const afterLimit = snap('t1', { sessionId: SID_A, status: 'busy' })

const fail = async (r: InputRig, extra: Partial<HookEvent>) => {
  const session = extra.error === 'rate_limit' ? afterLimit : snap('t1', { sessionId: SID_A, status: 'idle' })
  await r.hook('mac', 't1', 'StopFailure', extra, session)
  await r.flow.settled()
}

const codes = async (r: InputRig) => (await r.all('t1@mac')).flatMap((m) => m.blocks.flatMap((b) => (b.type === 'notice' ? [b.code] : [])))

const sent = (r: InputRig) => r.commands('mac', 'inbound').map((c) => c.args.text)

eachStore('a failed turn delivers the held message without a done notice', async (env) => {
  const r = await busy(env)
  await fail(r, PAYMENT)
  expect(sent(r)).toEqual(['waiting'])
  expect(await codes(r)).toEqual(['held_sent'])
})

eachStore('the next message after a failed turn goes out at once', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  await fail(r, PAYMENT)
  await r.send('t1@mac', 'again')
  expect(sent(r)).toEqual(['again'])
  expect(await codes(r)).toEqual([])
})

eachStore('a turn that failed on a full context keeps the queue and posts context_full once', async (env) => {
  const r = await busy(env)
  await r.mirror('mac', 't1', [{ kind: 'too_long', id: 'q1' }])
  await fail(r, TOO_LONG)
  expect(sent(r)).toEqual([])
  expect((await codes(r)).filter((c) => c !== 'held_sent')).toEqual(['context_full'])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toHaveLength(1)
})

eachStore('a full context holds the queue even before the transcript line arrives', async (env) => {
  const r = await busy(env)
  await fail(r, TOO_LONG)
  expect(sent(r)).toEqual([])
})

eachStore('a turn that failed on a limit keeps the queue, also when the machine comes back', async (env) => {
  const r = await busy(env)
  await fail(r, LIMIT)
  await r.flow.onMachineBack(r.session('t1@mac'), 'alive')
  await r.flow.settled()
  expect(sent(r)).toEqual([])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toHaveLength(1)
})

eachStore('a limit that the agent reports as the end of the turn delivers the held message without a done notice', async (env) => {
  const r = await busy(env)
  await r.hook('mac', 't1', 'StopFailure', LIMIT, snap('t1', { sessionId: SID_A, status: 'idle' }))
  await r.flow.settled()
  expect(sent(r)).toEqual(['waiting'])
  expect(await codes(r)).toEqual(['held_sent'])
})

eachStore('a limit with a question still open keeps the queue', async (env) => {
  const r = await busy(env)
  await r.hook('mac', 't1', 'StopFailure', LIMIT, snap('t1', { sessionId: SID_A, status: 'awaiting_answer' }))
  await r.flow.settled()
  expect(sent(r)).toEqual([])
})

eachStore('a message or alarm sent after a limit failure joins behind the queue', async (env) => {
  const r = await busy(env)
  await fail(r, LIMIT)
  await r.send('t1@mac', 'typed')
  await r.input.user.userMessage({ type: 'userMessage', conversationId: r.conversation('t1@mac'), text: 'alarm' }, 'alarm', true)
  await r.flow.settled()
  expect(sent(r)).toEqual([])
  expect((await r.store.held.entries(r.conversation('t1@mac'))).map((e) => e.text)).toEqual(['waiting', 'typed', 'alarm'])
})

eachStore('a queue kept by a limit is not delivered after a hub restart', async (env) => {
  const before = await busy(env)
  await fail(before, LIMIT)
  const r = await inputRig(env)
  await r.start('mac', [afterLimit])
  await r.flow.settled()
  expect(sent(r)).toEqual([])
  expect(await r.store.held.entries(r.conversation('t1@mac'))).toHaveLength(1)
})

eachStore('the idle reaper leaves a session waiting on a limit open', async (env) => {
  const r = await busy(env)
  await fail(r, LIMIT)
  const stopped: string[] = []
  const reaper = new IdleReaper({
    sessions: () => r.directory.list(),
    session: (key) => r.directory.get(key),
    closeMinutes: 0,
    warnMinutes: 0,
    isKeptOpen: () => Promise.resolve(false),
    isDetached: () => Promise.resolve(true),
    stopIfDetached: (s) => {
      stopped.push(s.key)
      return Promise.resolve(true)
    },
    clock: env.clock,
    send: () => Promise.resolve(undefined),
    edit: () => Promise.resolve(),
    markClosed: () => Promise.resolve(),
    onError: (e) => r.logged.push(e),
  })
  await reaper.sweep()
  await reaper.sweep()
  expect(stopped).toEqual([])
})

eachStore('a queue kept by a limit goes out after the next ordinary turn end', async (env) => {
  const r = await busy(env)
  await fail(r, LIMIT)
  await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, status: 'idle' }))
  await r.flow.settled()
  expect(sent(r)).toEqual(['waiting'])
})

eachStore('a failed subagent does not release the queue', async (env) => {
  const r = await busy(env)
  await r.hook('mac', 't1', 'StopFailure', { ...PAYMENT, agent_id: 'a1' }, snap('t1', { sessionId: SID_A, status: 'busy' }))
  await r.flow.settled()
  expect(sent(r)).toEqual([])
})
