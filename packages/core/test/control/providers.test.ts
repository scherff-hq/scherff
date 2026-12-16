import { expect } from 'bun:test'
import type { ProviderInfo } from '@scherff/protocol'
import type { Action, IntentResult } from '@scherff/sdk'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig, live } from './support'

const GEMINI: ProviderInfo = {
  id: 'gemini',
  label: 'Gemini',
  capabilities: {
    accounts: true,
    usage: true,
    context: true,
    handoff: true,
    rollover: true,
    compact: true,
    terminal: true,
    resume: true,
    pastSessions: true,
    subagents: true,
    login: true,
  },
}

const BOTH = [CLAUDE_PROVIDER, GEMINI]

const start = (over: Record<string, unknown> = {}): Action => ({ type: 'session.start', machineId: 'mac', cwd: '/w/demo', ...over })

const gemini = (tag: string, sessionId: string) => live(tag, { provider: 'gemini', sessionId })

const unsupported: IntentResult = { ok: false, code: 'not_supported', params: { provider: 'gemini' } }

eachStore('a Gemini start reaches the agent with provider gemini and no account', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH })
  expect(await r.act(start({ provider: 'gemini' }))).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toEqual([{ name: 'launch', args: { cwd: '/w/demo', provider: 'gemini' } }])
})

eachStore('a provider the machine did not declare is refused and nothing is sent', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(start({ provider: 'gemini' }))).toEqual({ ok: false, code: 'provider_unknown', params: { provider: 'gemini', machine: 'MacBook' } })
  expect(await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'gem0001', provider: 'gemini' })).toEqual({
    ok: false,
    code: 'provider_unknown',
    params: { provider: 'gemini', machine: 'MacBook' },
  })
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toEqual([])
  expect(r.commands('mac', 'resume')).toEqual([])
})

eachStore('resuming a past Gemini session sends gemini whatever the action says and the account is not sent', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH, sessions: [gemini('g1', 'gem0001')] })
  await r.down('mac')
  await r.up('mac', { providers: BOTH })
  expect(await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'gem0001' })).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toEqual([{ name: 'resume', args: { cwd: '/w/demo', provider: 'gemini', sessionId: 'gem0001' } }])
})

eachStore('the provider of a known conversation wins over the one in the action', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH, sessions: [gemini('g1', 'gem0001')] })
  await r.down('mac')
  await r.up('mac', { providers: BOTH })
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'gem0001', provider: 'claude' })
  await r.control.settled()
  expect(r.commands('mac', 'resume').map((c) => c.args)).toEqual([{ cwd: '/w/demo', provider: 'gemini', sessionId: 'gem0001' }])
})

eachStore('an unknown session without a provider is never started as Claude and one with a provider is', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH })
  const refused = await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'nobody01' })
  expect(refused).toMatchObject({ ok: false, code: 'provider_unknown' })
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toEqual([])
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'past0002', provider: 'gemini' })
  await r.control.settled()
  expect(r.commands('mac', 'resume').map((c) => c.args)).toEqual([{ cwd: '/w/demo', provider: 'gemini', sessionId: 'past0002' }])
})

eachStore('the resume button of a closed Gemini conversation sends gemini and is refused when the provider is gone', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH, sessions: [gemini('g1', 'gem0001')] })
  const conversationId = r.conversation('g1@mac')
  await r.down('mac')
  await r.up('mac', { providers: BOTH })
  expect(await r.act({ type: 'session.resume', conversationId })).toEqual({ ok: true })
  expect(r.commands('mac', 'resume').map((c) => c.args)).toEqual([{ cwd: '/w/demo', provider: 'gemini', sessionId: 'gem0001' }])
  await r.down('mac')
  await r.up('mac')
  expect(await r.act({ type: 'session.resume', conversationId })).toEqual({
    ok: false,
    code: 'provider_unknown',
    params: { provider: 'gemini', machine: 'MacBook' },
  })
})

const GEMINI_ACCOUNTS = [
  { provider: 'gemini', id: 'default', isDefault: true },
  { provider: 'gemini', id: 'ab12cd34', isDefault: false, email: 'b@example.com' },
]

const withoutAccounts: ProviderInfo = { ...GEMINI, capabilities: { ...GEMINI.capabilities, accounts: false } }

eachStore('switching the account of a Gemini session with an accounts block offers its own accounts and resumes through gemini', async (env) => {
  const r = await controlRig(env)
  const sessionId = 'gem0001'
  await r.up('mac', {
    providers: BOTH,
    providerAccounts: GEMINI_ACCOUNTS,
    sessions: [live('g1', { provider: 'gemini', sessionId, account: 'default' })],
    handlers: {
      stop: () => {
        r.agents.mac?.send({
          type: 'sessionEvent',
          event: { kind: 'bridge', session: live('g1', { provider: 'gemini', sessionId, connected: false, status: 'ended' }) },
        })
        return undefined
      },
    },
  })
  const conversationId = r.conversation('g1@mac')
  expect(await r.act({ type: 'session.switchAccount', conversationId })).toEqual({ ok: true })
  expect(await r.act({ type: 'session.switchAccount', conversationId, accountId: 'ab12cd34' })).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'resume').map((c) => c.args)).toEqual([{ cwd: '/w/demo', provider: 'gemini', sessionId, accountId: 'ab12cd34' }])
})

eachStore('switching the account of a Gemini session without an accounts block is refused and nothing is sent', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    providers: [CLAUDE_PROVIDER, withoutAccounts],
    providerAccounts: GEMINI_ACCOUNTS,
    sessions: [live('g1', { provider: 'gemini', sessionId: 'gem0001', account: 'default' })],
  })
  const conversationId = r.conversation('g1@mac')
  expect(await r.act({ type: 'session.switchAccount', conversationId, accountId: 'ab12cd34' })).toEqual(unsupported)
  expect(await r.act({ type: 'session.switchAccount', conversationId })).toEqual(unsupported)
  await r.control.settled()
  expect(r.commands('mac', 'stop')).toEqual([])
  expect(r.commands('mac', 'resume')).toEqual([])
})

eachStore('every Claude only action on a Gemini session refuses with not_supported', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH, sessions: [gemini('g1', 'gem0001')] })
  await r.up('srv', { providers: BOTH })
  const conversationId = r.conversation('g1@mac')
  expect(await r.act({ type: 'session.subagents', conversationId })).toEqual(unsupported)
  expect(await r.act({ type: 'session.compact', conversationId })).toEqual(unsupported)
  expect(await r.act({ type: 'session.terminal', conversationId, run: 'ls' })).toEqual(unsupported)
  expect(await r.act({ type: 'session.handoff', conversationId, target: 'srv' })).toEqual(unsupported)
  expect(r.commands('mac', 'subagents')).toEqual([])
  expect(r.commands('mac', 'terminal')).toEqual([])
})

eachStore('the dashboard lists both providers with clamped flags and Gemini has no account entry', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH, sessions: [gemini('g1', 'gem0001')] })
  const state = await r.control.dashboard.state()
  const mac = state.machines.find((m) => m.id === 'mac')
  expect(mac?.providers.map((p) => [p.id, p.label, p.capabilities.accounts, p.capabilities.resume])).toEqual([
    ['claude', 'Claude', true, true],
    ['gemini', 'Gemini', true, true],
  ])
  expect(Object.keys(mac?.accounts ?? {})).toEqual(['claude'])
  expect(state.machines.find((m) => m.id === 'srv')?.providers).toEqual([])
  const entry = state.sessions.find((s) => s.provider === 'gemini')
  expect(entry?.capabilities).toMatchObject({ accounts: true, terminal: false, context: true, resume: true, login: true })
  expect(entry?.actions.map((a) => a.action.type)).toEqual(['session.close', 'session.continueWith'])
})

eachStore('the dashboard keeps the last known provider labels of an offline machine', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH })
  await r.down('mac')
  await r.control.settled()
  const machine = (await r.dashboards()).at(-1)?.state.machines.find((m) => m.id === 'mac')
  expect(machine).toMatchObject({ online: false, providers: [], providerLabels: { claude: 'Claude', gemini: 'Gemini' } })
})

eachStore('a provider may declare rollover and handoff stays clamped', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: BOTH })
  const state = await r.control.dashboard.state()
  const capabilities = state.machines.find((m) => m.id === 'mac')?.providers.find((p) => p.id === 'gemini')?.capabilities
  expect(capabilities).toMatchObject({ rollover: true, handoff: false })
})
