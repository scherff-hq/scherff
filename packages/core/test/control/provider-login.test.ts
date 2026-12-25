import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig } from './support'
import type { ControlRig } from './support'

const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false, login: true } }
const GEMINI_ACCOUNTS = { ...GEMINI, capabilities: { ...GEMINI.capabilities, accounts: true } }
const NO_LOGIN = { id: 'plain', label: 'Plain', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false, login: false } }
const URL = 'https://accounts.google.com/o/oauth2/v2/auth?x=1'
const CODE = '4/0AeaYSHsecretcode'

const login = (over: Record<string, unknown> = {}): Action => ({ type: 'provider.login', machineId: 'mac', provider: 'gemini', ...over })
const codeAction = (code: string, over: Record<string, unknown> = {}): Action => ({
  type: 'provider.loginCode',
  machineId: 'mac',
  provider: 'gemini',
  code,
  ...over,
})

const prompt = (r: ControlRig, machine = 'mac', provider = 'gemini') => {
  r.agents[machine]?.send({ type: 'loginPrompt', provider, url: URL })
}

const result = (r: ControlRig, ok: boolean, reason?: string, machine = 'mac') => {
  r.agents[machine]?.send({ type: 'loginResult', provider: 'gemini', ok, ...(reason === undefined ? {} : { reason }) })
}

const controlId = async (r: ControlRig) => {
  const conversation = (await r.store.conversations.list()).find((c) => c.kind === 'control')
  if (conversation === undefined) throw new Error('no control conversation')
  return conversation.id
}

const type = async (r: ControlRig, text: string) => r.input.intents.userMessage({ type: 'userMessage', conversationId: await controlId(r), text }, 'telegram')

const rig = async (env: Parameters<typeof controlRig>[0], handlers: Parameters<ControlRig['up']>[1] = {}) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI, NO_LOGIN], ...handlers })
  return r
}

const linked = async (env: Parameters<typeof controlRig>[0]) => {
  const r = await rig(env)
  expect(await r.act(login())).toEqual({ ok: true })
  prompt(r)
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  return r
}

eachStore('a login asks the agent for that provider and shows nothing until the link comes', async (env) => {
  const r = await rig(env)
  expect(await r.act(login())).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toEqual([{ name: 'providerLogin', args: { provider: 'gemini' } }])
  expect(await r.control_()).toEqual([])
})

eachStore('the link card carries the link and the paste hint', async (env) => {
  const r = await linked(env)
  const [message] = await r.control_()
  expect(message?.blocks).toEqual([
    { type: 'notice', code: 'login_link', params: { url: URL, provider: 'gemini' } },
    { type: 'notice', code: 'paste_code' },
  ])
  expect(message?.notify).toBe(false)
})

eachStore('a provider without login, an unknown provider and an offline machine are refused and the agent hears nothing', async (env) => {
  const r = await rig(env)
  expect(await r.act(login({ provider: 'plain' }))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'plain' } })
  expect(await r.act(login({ provider: 'claude' }))).toMatchObject({ ok: false, code: 'not_supported' })
  expect(await r.act(login({ provider: 'ghost' }))).toMatchObject({ ok: false, code: 'not_supported' })
  expect(await r.act(login({ machineId: 'srv' }))).toMatchObject({ ok: false })
  expect(r.commands('mac', 'providerLogin')).toEqual([])
})

eachStore('a second tap shows the same card again and sends the agent nothing new', async (env) => {
  const r = await linked(env)
  expect(await r.act(login())).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toHaveLength(1)
  const cards = (await r.control_()).filter((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'login_link'))
  expect(cards).toHaveLength(2)
  expect(cards[1]?.blocks).toEqual(cards[0]?.blocks)
})

eachStore('a failed start leaves nothing pending so the next tap starts again', async (env) => {
  let attempt = 0
  const r = await rig(env, {
    handlers: {
      providerLogin: () => {
        attempt += 1
        if (attempt === 1) throw new AgentCommandError({ code: 'provider_failed', params: { provider: 'Gemini CLI', machine: 'MacBook' } })
        return undefined
      },
    },
  })
  expect(await r.act(login())).toMatchObject({ ok: false })
  expect(await r.act(login())).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toHaveLength(2)
})

eachStore('the owner next control text is the code: it goes to the agent, not to a conversation, and the message is never stored', async (env) => {
  const r = await linked(env)
  expect(await type(r, `  ${CODE.slice(0, 5)} ${CODE.slice(5)}\n`)).toMatchObject({ ok: true })
  expect(r.commands('mac', 'providerLoginCode')).toEqual([{ name: 'providerLoginCode', args: { provider: 'gemini', code: CODE } }])
  expect((await r.control_()).some((m) => m.author.kind === 'user')).toBe(false)
  expect(JSON.stringify(await r.store.events.after(0, 100_000))).not.toContain(CODE)
  expect(await type(r, 'again')).toEqual({ ok: false, code: 'not_supported' })
  expect(r.commands('mac', 'providerLoginCode')).toHaveLength(1)
})

eachStore('the loginCode action sends the code without a stored message and refuses when nothing is waiting', async (env) => {
  const r = await rig(env)
  expect(await r.act(codeAction(CODE))).toEqual({ ok: false, code: 'login_gone' })
  await r.act(login())
  expect(await r.act(codeAction(CODE))).toEqual({ ok: false, code: 'login_gone' })
  prompt(r)
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await r.act(codeAction('   '))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(codeAction(CODE))).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLoginCode')).toEqual([{ name: 'providerLoginCode', args: { provider: 'gemini', code: CODE } }])
  expect((await r.control_()).some((m) => m.author.kind === 'user')).toBe(false)
})

eachStore('text before the link, or with no login pending, is handled normally', async (env) => {
  const r = await rig(env)
  const asked = await r.control.chat.conversationId()
  await r.act(login())
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: asked, text: 'too early' }, 'web')).toEqual({
    ok: false,
    code: 'not_supported',
  })
  expect(r.commands('mac', 'providerLoginCode')).toEqual([])
  expect((await r.control_()).find((m) => m.author.kind === 'user')?.blocks).toEqual([{ type: 'markdown', text: 'too early' }])
})

eachStore('the code is never stored even when handing it to the agent fails', async (env) => {
  const r = await rig(env, {
    handlers: {
      providerLoginCode: () => {
        throw new AgentCommandError({ code: 'internal' })
      },
    },
  })
  await r.act(login())
  prompt(r)
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await type(r, CODE)).toMatchObject({ ok: false, code: 'internal' })
  expect((await r.control_()).some((m) => m.author.kind === 'user')).toBe(false)
  expect(JSON.stringify(await r.store.events.after(0, 100_000))).not.toContain(CODE)
})

eachStore('success edits the card to the result and drops the pending login', async (env) => {
  const r = await linked(env)
  await type(r, CODE)
  result(r, true)
  await until(async () => (await r.notices()).some((n) => n.code === 'provider_login_ok'))
  const messages = await r.control_()
  const card = messages.find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'provider_login_ok'))
  expect(card?.blocks).toEqual([{ type: 'notice', code: 'provider_login_ok', params: { provider: 'Gemini CLI', machine: 'MacBook' } }])
  expect(card?.actions).toEqual([])
  expect(messages.flatMap((m) => m.blocks).some((b) => b.type === 'notice' && b.code === 'login_link')).toBe(false)
  expect(await type(r, 'late')).toEqual({ ok: false, code: 'not_supported' })
  expect(await r.act(login())).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toHaveLength(2)
})

eachStore('failure shows the reason when there is one and a plain failure when there is not', async (env) => {
  const withReason = await linked(env)
  result(withReason, false, 'Error: invalid authorization code')
  await until(async () => (await withReason.notices()).some((n) => n.code === 'provider_login_failed_reason'))
  expect((await withReason.notices()).at(-1)).toEqual({
    code: 'provider_login_failed_reason',
    params: { provider: 'Gemini CLI', machine: 'MacBook', reason: 'Error: invalid authorization code' },
  })
  const plain = await rig(env)
  await plain.act(login())
  result(plain, false)
  await until(async () => (await plain.notices()).some((n) => n.code === 'provider_login_failed'))
  expect((await plain.notices()).at(-1)).toEqual({ code: 'provider_login_failed', params: { provider: 'Gemini CLI', machine: 'MacBook' } })
  const failed = (await plain.control_()).at(-1)
  expect(failed?.notify).toBe(true)
})

eachStore('a failure code from the agent becomes its own notice and never a sentence from the agent', async (env) => {
  const r = await linked(env)
  r.agents.mac?.send({ type: 'loginResult', provider: 'gemini', ok: false, code: 'link_too_long' })
  await until(async () => (await r.notices()).some((n) => n.code === 'provider_login_link_too_long'))
  expect((await r.notices()).at(-1)).toEqual({ code: 'provider_login_link_too_long', params: { provider: 'Gemini CLI', machine: 'MacBook' } })
})

eachStore('a prompt or result nobody asked for here posts nothing', async (env) => {
  const r = await rig(env)
  prompt(r)
  result(r, true)
  await r.control.settled()
  expect(await r.control_()).toEqual([])
})

eachStore('the machine going away ends its pending login', async (env) => {
  const r = await linked(env)
  await r.down('mac')
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI] })
  expect(await type(r, 'x')).toEqual({ ok: false, code: 'not_supported' })
})

eachStore('after the link dropped a new tap asks the agent again, the card arrives and the code is accepted', async (env) => {
  const r = await linked(env)
  await r.down('mac')
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI] })
  expect(await r.act(login())).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toEqual([{ name: 'providerLogin', args: { provider: 'gemini' } }])
  prompt(r)
  await until(async () => (await r.notices()).filter((n) => n.code === 'login_link').length === 2)
  expect(await r.act(codeAction(CODE))).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLoginCode')).toEqual([{ name: 'providerLoginCode', args: { provider: 'gemini', code: CODE } }])
})

eachStore('a link the agent sends again after the link dropped brings a new card that takes the code', async (env) => {
  const r = await linked(env)
  await r.down('mac')
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI] })
  prompt(r)
  await until(async () => (await r.notices()).filter((n) => n.code === 'login_link').length === 2)
  expect(await r.act(codeAction(CODE))).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLoginCode')).toEqual([{ name: 'providerLoginCode', args: { provider: 'gemini', code: CODE } }])
})

eachStore('the code never reaches the stored messages, the log, the events or the dashboard once used', async (env) => {
  const r = await linked(env)
  await type(r, CODE)
  result(r, false, 'rejected')
  await r.control.settled()
  const stored = JSON.stringify(await r.control_())
  expect(stored).not.toContain(CODE)
  expect(JSON.stringify(await r.store.events.after(0, 100_000))).not.toContain(CODE)
  expect(JSON.stringify(r.logged.map(String))).not.toContain(CODE)
  expect(JSON.stringify((await r.dashboards()).map((d) => d.state))).not.toContain(CODE)
  expect(JSON.stringify(r.commands('mac').filter((c) => c.name !== 'providerLoginCode'))).not.toContain(CODE)
})

eachStore('a claude account login and a provider login do not take each other text', async (env) => {
  const r = await rig(env)
  await r.act({ type: 'account.loginStart', machineId: 'mac', provider: 'claude' })
  r.agents.mac?.send({ type: 'login', event: { kind: 'url', url: 'https://claude.ai/x' } })
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  await type(r, 'abc')
  expect(r.commands('mac', 'loginCode')).toHaveLength(1)
  expect(r.commands('mac', 'providerLoginCode')).toEqual([])
})

const accountRig = async (env: Parameters<typeof controlRig>[0]) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_ACCOUNTS] })
  return r
}

const addResult = (r: ControlRig, over: Record<string, unknown>) => {
  r.agents.mac?.send({ type: 'loginResult', provider: 'gemini', ok: true, ...over })
}

eachStore('add sends the agent the add flag and ends with the saved notice', async (env) => {
  const r = await accountRig(env)
  expect(await r.act(login({ add: true }))).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toEqual([{ name: 'providerLogin', args: { provider: 'gemini', add: true } }])
  prompt(r)
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  addResult(r, { accountId: 'e5f6a7b8', email: 'b@example.com' })
  await until(async () => (await r.notices()).some((n) => n.code === 'account_saved'))
  expect((await r.notices()).at(-1)).toEqual({ code: 'account_saved', params: { email: 'b@example.com' } })
})

eachStore('a duplicate result ends with the duplicate notice naming the e-mail', async (env) => {
  const r = await accountRig(env)
  await r.act(login({ add: true }))
  addResult(r, { ok: false, code: 'duplicate', email: 'b@example.com' })
  await until(async () => (await r.notices()).some((n) => n.code === 'account_duplicate'))
  expect((await r.notices()).at(-1)).toEqual({ code: 'account_duplicate', params: { email: 'b@example.com' } })
})

eachStore('logging in an existing account sends its id and ends with the plain login notice', async (env) => {
  const r = await accountRig(env)
  expect(await r.act(login({ accountId: 'e5f6a7b8' }))).toEqual({ ok: true })
  expect(r.commands('mac', 'providerLogin')).toEqual([{ name: 'providerLogin', args: { provider: 'gemini', accountId: 'e5f6a7b8' } }])
  addResult(r, { accountId: 'e5f6a7b8', email: 'b@example.com' })
  await until(async () => (await r.notices()).some((n) => n.code === 'provider_login_ok'))
})

eachStore('add and an account id need the accounts capability', async (env) => {
  const r = await rig(env)
  expect(await r.act(login({ add: true }))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'gemini' } })
  expect(await r.act(login({ accountId: 'e5f6a7b8' }))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'gemini' } })
  expect(r.commands('mac', 'providerLogin')).toEqual([])
})

const GEMINI_LOGIN_CAPS = GEMINI

const authRefusal = () => {
  throw new AgentCommandError({ code: 'provider_auth', params: { provider: 'Gemini CLI', machine: 'MacBook', command: 'gemini' } })
}

const offering = async (r: ControlRig) => (await r.control_()).filter((m) => m.actions.some((row) => row.some((b) => b.action.type === 'provider.login')))

eachStore('a successful login clears the login offer left by a failed launch', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_LOGIN_CAPS], handlers: { launch: authRefusal } })
  await r.act({ type: 'session.start', machineId: 'mac', cwd: '/w/demo', provider: 'gemini' })
  await r.control.settled()
  expect(await offering(r)).toHaveLength(1)
  expect(await r.act(login())).toEqual({ ok: true })
  prompt(r)
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await offering(r)).toHaveLength(1)
  result(r, true)
  await until(async () => (await r.notices()).some((n) => n.code === 'provider_login_ok'))
  expect(await offering(r)).toHaveLength(0)
})

eachStore('a failed login keeps the login offer and repeated failed launches leave only one offer', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_LOGIN_CAPS], handlers: { launch: authRefusal } })
  await r.act({ type: 'session.start', machineId: 'mac', cwd: '/w/demo', provider: 'gemini' })
  await r.control.settled()
  await r.act({ type: 'session.start', machineId: 'mac', cwd: '/w/demo', provider: 'gemini' })
  await r.control.settled()
  expect(await offering(r)).toHaveLength(1)
  expect(await r.act(login())).toEqual({ ok: true })
  prompt(r)
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  result(r, false)
  await until(async () => (await r.notices()).some((n) => n.code === 'provider_login_failed'))
  expect(await offering(r)).toHaveLength(1)
})

eachStore('a login with a one-time code shows the code, takes no typed text as the answer and ends with the result', async (env) => {
  const r = await rig(env)
  expect(await r.act(login())).toEqual({ ok: true })
  r.agents.mac?.send({ type: 'loginPrompt', provider: 'gemini', url: URL, userCode: 'ABCD-12345' })
  await until(async () => (await r.notices()).some((n) => n.code === 'enter_code'))
  const [message] = await r.control_()
  expect(message?.blocks).toEqual([
    { type: 'notice', code: 'login_link', params: { url: URL, provider: 'gemini' } },
    { type: 'notice', code: 'enter_code', params: { code: 'ABCD-12345' } },
  ])
  await type(r, 'hello')
  expect(await r.act(codeAction('hello'))).toMatchObject({ ok: false, code: 'login_gone' })
  expect(r.commands('mac', 'providerLoginCode')).toEqual([])
  result(r, true)
  await until(async () => (await r.notices()).some((n) => n.code === 'provider_login_ok'))
  expect(JSON.stringify(await r.control_())).not.toContain('ABCD-12345')
})
