import { expect } from 'bun:test'
import type { ProviderAccount, ProviderInfo } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig, live } from './support'
import type { ControlRig } from './support'

const CODEX: ProviderInfo = { ...CLAUDE_PROVIDER, id: 'codex', label: 'Codex' }
const MODELS = [
  { id: 'luna[low]', label: 'Luna (low)' },
  { id: 'luna[high]', label: 'Luna (high)' },
]
const ACCOUNTS: ProviderAccount[] = [
  { provider: 'codex', id: 'default', isDefault: true, loggedIn: true, models: MODELS },
  { provider: 'codex', id: 'ab12cd34', isDefault: false, loggedIn: true, models: MODELS },
]

const start = (over: Record<string, unknown> = {}): Action => ({
  type: 'session.start',
  machineId: 'mac',
  cwd: '/w/demo',
  provider: 'codex',
  accountId: 'default',
  ...over,
})

async function rigOf(env: StoreEnv, status: 'idle' | 'busy' = 'idle'): Promise<ControlRig> {
  const r = await controlRig(env)
  await r.up('mac', {
    providers: [CLAUDE_PROVIDER, CODEX],
    providerAccounts: ACCOUNTS,
    connections: true,
    sessions: [live('c1', { provider: 'codex', account: 'default', model: 'luna[high]', status })],
    handlers: { setModel: () => undefined },
  })
  return r
}

const lastModels = async (r: ControlRig) => (await r.control.dashboard.state()).machines[0]?.accounts.codex?.map((a) => a.lastModel)

eachStore('a session starts on the chosen model and the account remembers it', async (env) => {
  const r = await rigOf(env)
  expect(await r.act(start({ model: 'luna[low]' }))).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'codex', accountId: 'default', model: 'luna[low]' })
  expect(await lastModels(r)).toEqual(['luna[low]', undefined])
})

eachStore('a start without a model goes back to the default of the agent', async (env) => {
  const r = await rigOf(env)
  await r.act(start({ model: 'luna[low]' }))
  await r.control.settled()
  await r.act(start({ cwd: '/w/other' }))
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/other', provider: 'codex', accountId: 'default' })
  expect(await lastModels(r)).toEqual([undefined, undefined])
})

eachStore('a start that must not be remembered leaves the remembered model alone', async (env) => {
  const r = await rigOf(env)
  await r.act(start({ model: 'luna[low]' }))
  await r.control.settled()
  await r.act(start({ cwd: '/w/other', remember: false }))
  await r.act(start({ cwd: '/w/third', model: 'luna[high]', remember: false }))
  await r.control.settled()
  expect(await lastModels(r)).toEqual(['luna[low]', undefined])
})

eachStore('a model the account does not offer is refused', async (env) => {
  const r = await rigOf(env)
  expect(await r.act(start({ model: 'gone' }))).toEqual({ ok: false, code: 'action_stale' })
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toEqual([])
})

eachStore('an open session shows its model and the ones it can change to', async (env) => {
  const r = await rigOf(env)
  const state = await r.control.dashboard.state()
  expect(state.sessions[0]).toMatchObject({ model: 'luna[high]', models: MODELS })
  expect(state.machines[0]?.accounts.codex?.[0]?.models).toEqual(MODELS)
})

eachStore('changing the model of an idle session tells the agent and is remembered', async (env) => {
  const r = await rigOf(env)
  const conversationId = r.conversation('c1@mac')
  expect(await r.act({ type: 'session.setModel', conversationId, model: 'luna[low]' })).toEqual({ ok: true })
  expect(r.commands('mac', 'setModel')).toEqual([{ name: 'setModel', args: { tag: 'c1', model: 'luna[low]' } }])
  expect(await lastModels(r)).toEqual(['luna[low]', undefined])
})

eachStore('a busy session and a model that is not offered are refused', async (env) => {
  const busy = await rigOf(env, 'busy')
  expect(await busy.act({ type: 'session.setModel', conversationId: busy.conversation('c1@mac'), model: 'luna[low]' })).toEqual({
    ok: false,
    code: 'session_busy',
  })
  expect(busy.commands('mac', 'setModel')).toEqual([])
  const idle = await rigOf(env)
  expect(await idle.act({ type: 'session.setModel', conversationId: idle.conversation('c1@mac'), model: 'gone' })).toEqual({ ok: false, code: 'action_stale' })
  expect(idle.commands('mac', 'setModel')).toEqual([])
})

const CLAUDE_MODELS = [
  { id: 'opus[low]', label: 'Opus (low)' },
  { id: 'opus[high]', label: 'Opus (high)' },
]

async function claudeRig(env: StoreEnv): Promise<ControlRig> {
  const r = await controlRig(env)
  await r.up('mac', {
    connections: true,
    accounts: [{ id: 'default', isDefault: true, models: CLAUDE_MODELS }],
    sessions: [live('t1', { account: 'default', model: 'claude-opus-5-6', modelChoice: 'opus[high]' })],
    handlers: { setModel: () => undefined },
  })
  return r
}

eachStore('a Claude session shows its chosen model and changes it like the others', async (env) => {
  const r = await claudeRig(env)
  expect((await r.control.dashboard.state()).sessions[0]).toMatchObject({ model: 'opus[high]', models: CLAUDE_MODELS })
  const conversationId = r.conversation('t1@mac')
  expect(await r.act({ type: 'session.setModel', conversationId, model: 'opus[low]' })).toEqual({ ok: true })
  expect(r.commands('mac', 'setModel').at(-1)?.args).toEqual({ tag: 't1', model: 'opus[low]' })
  expect((await r.control.dashboard.state()).machines[0]?.accounts.claude?.[0]?.lastModel).toBe('opus[low]')
})

eachStore('a Claude start takes an offered model and an unknown one is refused', async (env) => {
  const r = await claudeRig(env)
  const claude = { provider: 'claude', accountId: 'default' }
  expect(await r.act(start({ ...claude, model: 'gone' }))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(start({ ...claude, model: 'opus[low]' }))).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toMatchObject({ accountId: 'default', model: 'opus[low]' })
})
