import { expect } from 'bun:test'
import type { ProviderInfo, SessionInfo } from '@scherff/protocol'
import { until } from '../support/helpers'
import { SID_A, SID_B, SID_C } from '../support/sessions'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { flowRig, snap } from './support'
import type { FlowRig } from './support'

async function started(env: Parameters<typeof flowRig>[0], session: SessionInfo): Promise<FlowRig> {
  const r = await flowRig(env)
  r.connect('mac', [session])
  await until(() => r.directory.get(`${session.tag}@mac`)?.conversationId !== undefined)
  return r
}

const conversationOf = async (r: FlowRig, key: string) => {
  const found = await r.store.conversations.get(r.session(key).conversationId ?? '')
  if (found === undefined) throw new Error(`no conversation for ${key}`)
  return found
}

async function connect(r: FlowRig, session: SessionInfo): Promise<void> {
  await r.directory.upsert('mac', session)
  await r.flow.settled()
}

eachStore('rollover numbers the successor base 2 then base 3 from the root title', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  const first = await conversationOf(r, 't1@mac')
  await r.flow.onRollover('mac', 't1', 'ignored 9', 't2')
  await connect(r, snap('t2', { sessionId: SID_B, name: 'ignored 9' }))
  const second = await conversationOf(r, 't2@mac')
  expect(second).toMatchObject({ title: 'base 2', titleSource: 'name', rolledFrom: first.id, sessionId: SID_B })
  await r.flow.onRollover('mac', 't2', 'ignored 10', 't3')
  await connect(r, snap('t3', { sessionId: SID_C, transcriptTitle: 'unrelated AI title' }))
  const third = await conversationOf(r, 't3@mac')
  expect(third).toMatchObject({ title: 'base 3', rolledFrom: second.id })
  expect((await r.store.conversations.get(first.id))?.status).toBe('closed')
  expect((await r.store.conversations.get(second.id))?.status).toBe('closed')
  expect(third.id).not.toBe(second.id)
})

eachStore('a root title ending in a number is numbered from itself, not counted on', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'fix issue 42' }))
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  await connect(r, snap('t2', { sessionId: SID_B }))
  expect((await conversationOf(r, 't2@mac')).title).toBe('fix issue 42 2')
  await r.flow.onRollover('mac', 't2', 'x', 't3')
  await connect(r, snap('t3', { sessionId: SID_C }))
  expect((await conversationOf(r, 't3@mac')).title).toBe('fix issue 42 3')
})

eachStore('successor found by toTag gets rolledFrom', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  const first = await conversationOf(r, 't1@mac')
  await connect(r, snap('t2', { sessionId: SID_B, name: 'launch name' }))
  const early = await conversationOf(r, 't2@mac')
  expect(early.rolledFrom).toBeUndefined()
  await r.flow.onRollover('mac', 't1', 'launch name', 't2')
  const linked = await r.store.conversations.get(early.id)
  expect(linked).toMatchObject({ id: early.id, title: 'base 2', rolledFrom: first.id })
  expect(await r.store.conversations.list()).toHaveLength(2)
})

eachStore('a rollover without toTag closes the predecessor and links nothing', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  await r.flow.onRollover('mac', 't1', 'base 2')
  expect((await conversationOf(r, 't1@mac')).status).toBe('closed')
  expect(await r.store.conversations.list()).toHaveLength(1)
})

eachStore('chain survives restart and handoff', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  const first = await conversationOf(r, 't1@mac')
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  await connect(r, snap('t2', { sessionId: SID_B, name: 'x' }))
  const second = await conversationOf(r, 't2@mac')
  const again = await r.reopen()
  const resumed = await again.upsert('mac', snap('t9', { sessionId: SID_B, name: 'base', conversationTitle: 'handoff note text' }))
  expect(resumed.conversationId).toBe(second.id)
  await again.markHandedOff(SID_B, 'srv', '/srv/demo')
  const moved = await again.upsert('srv', snap('t5', { cwd: '/srv/demo', sessionId: SID_B, conversationTitle: 'another subject' }))
  expect(moved.conversationId).toBe(second.id)
  const stored = await r.store.conversations.get(second.id)
  expect(stored).toMatchObject({ title: 'base 2', rolledFrom: first.id, machineId: 'srv' })
  expect((await r.store.conversations.get(first.id))?.title).toBe('base')
})

eachStore('a late successor joins the chain through its tag', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  const first = await conversationOf(r, 't1@mac')
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  const opened = (await r.store.conversations.list()).filter((c) => c.id !== first.id)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ title: 'base 2', rolledFrom: first.id, machineId: 'mac', status: 'open' })
  await connect(r, snap('t2', { sessionId: SID_B }))
  expect(await r.store.conversations.list()).toHaveLength(2)
  expect((await conversationOf(r, 't2@mac')).id).toBe(opened[0]?.id ?? '')
})

eachStore('the rolled over notice carries the title the successor conversation gets', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  await r.flow.onRollover('mac', 't1', 'ignored 9', 't2')
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'notice', code: 'rolled_over', params: { title: 'base 2' } }]])
})

eachStore('a rollover racing the successor directory upsert does not open a duplicate conversation', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  const pending = r.directory.upsert('mac', snap('t2', { sessionId: SID_B, name: 'x' }))
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  await pending
  await r.flow.settled()
  expect(await r.store.conversations.list()).toHaveLength(2)
})

const GEMINI: ProviderInfo = { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, rollover: true } }

eachStore('the successor takes the target provider', async (env) => {
  const r = await flowRig(env)
  r.connect('mac', [snap('t1', { sessionId: SID_A, name: 'base' })], { providers: [CLAUDE_PROVIDER, GEMINI] })
  await until(() => r.directory.get('t1@mac')?.conversationId !== undefined)
  await r.flow.onRollover('mac', 't1', 'x', 't2', 'gemini')
  const successor = (await r.store.conversations.list()).find((c) => c.rolledFrom !== undefined)
  expect(successor).toMatchObject({ provider: 'gemini', title: 'base 2', status: 'open' })
})

eachStore('keep leaves the old conversation open', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, name: 'base' }))
  const first = await conversationOf(r, 't1@mac')
  await r.flow.onRollover('mac', 't1', 'x', 't2', undefined, true)
  expect((await r.store.conversations.get(first.id))?.status).toBe('open')
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'notice', code: 'rolled_over', params: { title: 'base 2' } }]])
  const successor = (await r.store.conversations.list()).find((c) => c.id !== first.id)
  expect(successor).toMatchObject({ rolledFrom: first.id, status: 'open' })
})

eachStore('a provider session that rolls over is linked', async (env) => {
  const r = await flowRig(env)
  r.connect('mac', [snap('g1', { sessionId: SID_A, provider: 'gemini', name: 'base' })], { providers: [CLAUDE_PROVIDER, GEMINI] })
  await until(() => r.directory.get('g1@mac')?.conversationId !== undefined)
  const first = await conversationOf(r, 'g1@mac')
  await r.flow.onRollover('mac', 'g1', 'x', 'g2', 'gemini')
  const successor = (await r.store.conversations.list()).find((c) => c.id !== first.id)
  expect(successor).toMatchObject({ rolledFrom: first.id, provider: 'gemini' })
  expect((await r.store.conversations.get(first.id))?.status).toBe('closed')
})

eachStore('a failed continue posts a notice with the reason and leaves the conversation open', async (env) => {
  const r = await flowRig(env)
  r.connect('mac', [snap('t1', { sessionId: SID_A, name: 'base' })], { providers: [CLAUDE_PROVIDER, GEMINI] })
  await until(() => r.directory.get('t1@mac')?.conversationId !== undefined)
  const first = await conversationOf(r, 't1@mac')
  await r.flow.onRolloverFailed('mac', 't1', 'gemini', { code: 'provider_unknown', params: { provider: 'gemini', machine: 'MacBook' } })
  expect(await r.blocks('t1@mac')).toEqual([
    [
      { type: 'notice', code: 'continue_failed', params: { provider: 'Gemini' } },
      { type: 'notice', code: 'provider_unknown', params: { provider: 'gemini', machine: 'MacBook' } },
    ],
  ])
  expect((await r.store.conversations.get(first.id))?.status).toBe('open')
})

eachStore('a close failure after the rollover was announced reopens the old conversation and names only the close problem', async (env) => {
  const r = await flowRig(env)
  r.connect('mac', [snap('t1', { sessionId: SID_A, name: 'base' })], { providers: [CLAUDE_PROVIDER] })
  await until(() => r.directory.get('t1@mac')?.conversationId !== undefined)
  const first = await conversationOf(r, 't1@mac')
  await r.flow.onRollover('mac', 't1', 'x', 't2')
  expect((await r.store.conversations.get(first.id))?.status).toBe('closed')
  await r.flow.onRolloverFailed('mac', 't1', 'claude', { code: 'close_failed' })
  expect((await r.store.conversations.get(first.id))?.status).toBe('open')
  const notices = (await r.blocks('t1@mac')).flat().flatMap((b) => (b.type === 'notice' ? [b.code] : []))
  expect(notices).toEqual(['rolled_over', 'close_failed'])
})

const GEMINI_PROVIDER: ProviderInfo = {
  id: 'gemini',
  label: 'Gemini',
  capabilities: { ...CLAUDE_PROVIDER.capabilities, terminal: false, accounts: false },
}

eachStore('a session of a provider without a terminal that ends on its own closes its conversation, a terminal session does not', async (env) => {
  const r = await flowRig(env)
  r.connect('mac', [snap('g1', { sessionId: SID_A, provider: 'gemini' }), snap('c1', { sessionId: SID_B })], { providers: [CLAUDE_PROVIDER, GEMINI_PROVIDER] })
  await until(() => r.directory.get('g1@mac')?.conversationId !== undefined && r.directory.get('c1@mac')?.conversationId !== undefined)
  for (const tag of ['g1', 'c1']) {
    await r.directory.upsert(
      'mac',
      snap(tag, { sessionId: tag === 'g1' ? SID_A : SID_B, provider: tag === 'g1' ? 'gemini' : 'claude', connected: false, status: 'ended' }),
    )
    await r.flow.onBridge(r.session(`${tag}@mac`))
  }
  expect((await conversationOf(r, 'g1@mac')).status).toBe('closed')
  expect((await conversationOf(r, 'c1@mac')).status).toBe('open')
})
