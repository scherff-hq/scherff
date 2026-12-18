import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { LoginResult } from '@scherff/protocol'
import type { Action, IntentResult, NoticeCode } from '@scherff/sdk'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig } from './support'
import type { ControlRig } from './support'

const GEMINI_ACCOUNTS = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: true, login: true } }

const begin = (machineId = 'mac', over: Record<string, unknown> = {}): Action => ({ type: 'account.loginStart', machineId, provider: 'claude', ...over })

const url = (r: ControlRig, machine: string, link = 'https://claude.ai/login/abc') => {
  r.agents[machine]?.send({ type: 'login', event: { kind: 'url', url: link } })
}

const done = (r: ControlRig, machine: string, result: LoginResult) => {
  r.agents[machine]?.send({ type: 'login', event: { kind: 'done', result } })
}

const controlId = async (r: ControlRig) => {
  const conversation = (await r.store.conversations.list()).find((c) => c.kind === 'control')
  if (conversation === undefined) throw new Error('no control conversation')
  return conversation.id
}

const type = async (r: ControlRig, text: string) => r.input.intents.userMessage({ type: 'userMessage', conversationId: await controlId(r), text }, 'web')

const linked = async (env: Parameters<typeof controlRig>[0]) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.act(begin())
  url(r, 'mac')
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  return r
}

eachStore('the login link is posted with the paste hint and a cancel button for that flow', async (env) => {
  const r = await linked(env)
  expect(r.commands('mac', 'loginStart')).toHaveLength(1)
  const [message] = await r.control_()
  expect(message?.blocks).toEqual([
    { type: 'notice', code: 'login_link', params: { url: 'https://claude.ai/login/abc', provider: 'claude' } },
    { type: 'notice', code: 'paste_code' },
  ])
  expect(message?.notify).toBe(false)
  const button = message?.actions[0]?.[0]
  expect(button?.action).toEqual({ type: 'account.loginCancel', machineId: 'mac', provider: 'claude', key: 'k1' })
  expect(button?.label).toEqual({ code: 'button_login_cancel' })
})

eachStore('text in the control conversation after the link is the code, typed without whitespace and never stored', async (env) => {
  const r = await linked(env)
  expect(await type(r, '  ab cd\n12 ')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'loginCode')).toEqual([{ name: 'loginCode', args: { code: 'abcd12' } }])
  expect((await r.control_()).some((m) => m.author.kind === 'user')).toBe(false)
  expect(JSON.stringify(await r.store.events.after(0, 100_000))).not.toContain('abcd12')
  expect(await type(r, 'again')).toEqual({ ok: false, code: 'not_supported' })
  expect(r.commands('mac', 'loginCode')).toHaveLength(1)
})

eachStore('the code is never stored even when handing it to the machine fails', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      loginCode: () => {
        throw new AgentCommandError({ code: 'internal' })
      },
    },
  })
  await r.act(begin())
  url(r, 'mac')
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await type(r, 'secret9x')).toMatchObject({ ok: false, code: 'internal' })
  expect((await r.control_()).some((m) => m.author.kind === 'user')).toBe(false)
  expect(JSON.stringify(await r.store.events.after(0, 100_000))).not.toContain('secret9x')
})

eachStore('text without a login flow, or before the link is shown, is handled normally', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const asked = await r.control.chat.conversationId()
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: asked, text: 'hello' }, 'web')).toEqual({ ok: false, code: 'not_supported' })
  await r.act(begin())
  expect(await type(r, 'too early')).toEqual({ ok: false, code: 'not_supported' })
  expect(r.commands('mac', 'loginCode')).toEqual([])
  expect((await r.control_()).find((m) => m.author.kind === 'user')?.blocks).toEqual([{ type: 'markdown', text: 'hello' }])
})

eachStore('the finished login posts its result loudly, drops the cancel button and ends the flow', async (env) => {
  const cases: [LoginResult, { code: NoticeCode; params?: Record<string, string> }][] = [
    [
      { kind: 'saved', email: 'new@x' },
      { code: 'account_saved', params: { email: 'new@x' } },
    ],
    [
      { kind: 'duplicate', email: 'me@x' },
      { code: 'account_duplicate', params: { email: 'me@x' } },
    ],
    [{ kind: 'failed' }, { code: 'login_failed' }],
    [{ kind: 'cancelled' }, { code: 'login_cancelled' }],
  ]
  for (const [result, notice] of cases) {
    const r = await linked(env)
    done(r, 'mac', result)
    await until(async () => (await r.notices()).some((n) => n.code === notice.code))
    const messages = await r.control_()
    expect(messages[0]?.actions).toEqual([])
    expect(messages.at(-1)?.blocks).toEqual([{ type: 'notice', ...notice }])
    expect(messages.at(-1)?.notify).toBe(true)
    expect(await type(r, 'late')).toEqual({ ok: false, code: 'not_supported' })
  }
})

eachStore('a finished login nobody started here posts nothing', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  done(r, 'mac', { kind: 'saved', email: 'x@x' })
  await r.control.settled()
  expect(await r.control_()).toEqual([])
})

eachStore('a start that did not begin says another login is in progress and offers to cancel it', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { handlers: { loginStart: () => ({ started: false, key: 'k0' }) } })
  await r.act(begin())
  const [message] = await r.control_()
  expect(message?.blocks).toEqual([{ type: 'notice', code: 'login_busy' }])
  expect(message?.actions[0]?.[0]?.action).toEqual({ type: 'account.loginCancel', machineId: 'mac', provider: 'claude', key: 'k0' })
})

eachStore('a start that did not begin keeps the running flow waiting for its code', async (env) => {
  const r = await controlRig(env)
  let attempt = 0
  await r.up('mac', {
    handlers: {
      loginStart: () => {
        attempt += 1
        return { started: attempt === 1, key: 'k1' }
      },
    },
  })
  await r.act(begin())
  url(r, 'mac')
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  await r.act(begin())
  expect((await r.notices()).map((n) => n.code)).toEqual(['login_link', 'paste_code', 'login_busy'])
  expect(await type(r, 'code')).toMatchObject({ ok: true })
})

eachStore('a start the machine fails keeps the previous flow', async (env) => {
  const r = await controlRig(env)
  let attempt = 0
  await r.up('mac', {
    handlers: {
      loginStart: () => {
        attempt += 1
        if (attempt === 2) throw new AgentCommandError({ code: 'internal' })
        return { started: true, key: 'k1' }
      },
    },
  })
  await r.act(begin())
  url(r, 'mac')
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await r.act(begin())).toEqual({ ok: false, code: 'internal' })
  expect(await type(r, 'code')).toMatchObject({ ok: true })
})

eachStore('cancelling goes to the machine with the key, a known flow reports through its own result', async (env) => {
  const r = await linked(env)
  const action = (await r.control_())[0]?.actions[0]?.[0]?.action
  if (action === undefined) throw new Error('no cancel action')
  expect(await r.act(action)).toEqual({ ok: true })
  expect(r.commands('mac', 'loginCancel')).toEqual([{ name: 'loginCancel', args: { key: 'k1' } }])
  expect((await r.notices()).filter((n) => n.code === 'login_cancelled')).toEqual([])
  done(r, 'mac', { kind: 'cancelled' })
  await until(async () => (await r.notices()).some((n) => n.code === 'login_cancelled'))
  expect((await r.notices()).filter((n) => n.code === 'login_cancelled')).toHaveLength(1)
})

eachStore('cancelling after the hub forgot the flow still reaches the machine and reports once', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { handlers: { loginCancel: (a) => ({ cancelled: a.key === 'k1' }) } })
  expect(await r.act({ type: 'account.loginCancel', machineId: 'mac', provider: 'claude', key: 'k1' })).toEqual({ ok: true })
  expect(r.commands('mac', 'loginCancel')).toEqual([{ name: 'loginCancel', args: { key: 'k1' } }])
  expect(await r.notices()).toEqual([{ code: 'login_cancelled' }])
  expect(await r.act({ type: 'account.loginCancel', machineId: 'mac', provider: 'claude', key: 'zz' })).toEqual({ ok: false, code: 'login_gone' })
  expect(await r.notices()).toEqual([{ code: 'login_cancelled' }])
})

eachStore('a link the agent sends again after the link dropped brings a new card with its cancel button that takes the code', async (env) => {
  const r = await linked(env)
  const code: Action = { type: 'account.loginCode', machineId: 'mac', provider: 'claude', code: 'abc' }
  await r.down('mac')
  await r.up('mac')
  expect(await r.act(code)).toEqual({ ok: false, code: 'login_gone' })
  url(r, 'mac')
  await until(async () => (await r.notices()).filter((n) => n.code === 'login_link').length === 2)
  const cards = await r.control_()
  expect(cards.at(-1)?.actions[0]?.[0]?.action).toEqual({ type: 'account.loginCancel', machineId: 'mac', provider: 'claude', key: 'k1' })
  expect(cards.at(0)?.actions).toEqual([])
  expect(await r.act(code)).toEqual({ ok: true })
  expect(r.commands('mac', 'loginCode')).toEqual([{ name: 'loginCode', args: { code: 'abc' } }])
})

eachStore('a tap after the link dropped and before the agent is back still takes the code of the waiting login', async (env) => {
  const r = await linked(env)
  await r.down('mac')
  await r.up('mac', { handlers: { loginStart: () => ({ started: false, key: 'k1' }) } })
  expect(await r.act(begin())).toEqual({ ok: true })
  expect(await r.act({ type: 'account.loginCode', machineId: 'mac', provider: 'claude', code: 'abc' })).toEqual({ ok: true })
  expect(r.commands('mac', 'loginCode')).toEqual([{ name: 'loginCode', args: { code: 'abc' } }])
})

eachStore('a link nobody asked for posts nothing', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  url(r, 'mac')
  await r.control.settled()
  expect(await r.control_()).toEqual([])
})

eachStore('the login code action strips whitespace and needs a flow that waits for it', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const code: Action = { type: 'account.loginCode', machineId: 'mac', provider: 'claude', code: ' a b\nc ' }
  expect(await r.act(code)).toEqual({ ok: false, code: 'login_gone' })
  await r.act(begin())
  url(r, 'mac')
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await r.act(code)).toEqual({ ok: true })
  expect(r.commands('mac', 'loginCode')).toEqual([{ name: 'loginCode', args: { code: 'abc' } }])
  expect(await r.act(code)).toEqual({ ok: false, code: 'login_gone' })
})

eachStore('login actions need a provider with accounts and an online machine', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const unsupported: IntentResult = { ok: false, code: 'not_supported', params: { provider: 'unknown-provider' } }
  expect(await r.act(begin('mac', { provider: 'unknown-provider' }))).toEqual(unsupported)
  expect(await r.act({ type: 'account.loginCode', machineId: 'mac', provider: 'unknown-provider', code: 'x' })).toEqual(unsupported)
  expect(await r.act({ type: 'account.loginCancel', machineId: 'mac', provider: 'unknown-provider' })).toEqual(unsupported)
  expect(await r.act(begin('srv'))).toEqual({ ok: false, code: 'offline' })
  expect(r.commands('mac')).toEqual([])
})

eachStore('with two machines the code goes to the machine that waits for it', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.up('srv')
  await r.act(begin('srv'))
  url(r, 'srv')
  await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
  expect(await type(r, 'abc')).toMatchObject({ ok: true })
  expect(r.commands('srv', 'loginCode')).toHaveLength(1)
  expect(r.commands('mac', 'loginCode')).toEqual([])
})

eachStore('a result that follows the link at once still drops the cancel button', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.act(begin())
  url(r, 'mac')
  done(r, 'mac', { kind: 'saved', email: 'new@x' })
  await until(async () => (await r.notices()).some((n) => n.code === 'account_saved'))
  await r.control.settled()
  expect((await r.control_())[0]?.actions).toEqual([])
})

eachStore('account.loginStart refuses ACP providers and tells the agent nothing', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, { ...GEMINI_ACCOUNTS }] })
  expect(await r.act(begin('mac', { provider: 'gemini' }))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'gemini' } })
  expect(r.commands('mac', 'loginStart')).toEqual([])
})
