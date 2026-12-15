import { describe, expect, test } from 'bun:test'
import type { CommandHandlers } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import { GoneWaiters, SWITCH_STOP_TIMEOUT_MS } from '../../src/index'
import { manualClock } from '../input/support'
import { rejection, until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig, live } from './support'
import type { ControlRig } from './support'

const T1 = 'cafe0001'

const switchTo = (r: ControlRig, over: Record<string, unknown> = {}): Action => ({
  type: 'session.switchAccount',
  conversationId: r.conversation('t1@mac'),
  accountId: 'ab12cd34',
  ...over,
})

const ending = (r: ControlRig): CommandHandlers => ({
  stop: () => {
    r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('t1', { sessionId: T1, connected: false, status: 'ended' }) } })
    return undefined
  },
})

const names = (r: ControlRig): string[] =>
  r
    .commands('mac')
    .map((c) => c.name)
    .filter((n) => ['isHosted', 'stop', 'resume'].includes(n))

const sessionNotices = async (r: ControlRig, key = 't1@mac') =>
  (await r.all(key))
    .flatMap((m) => m.blocks)
    .flatMap((b) => (b.type === 'notice' ? [b.params === undefined ? { code: b.code } : { code: b.code, params: b.params }] : []))

const idle = async (r: ControlRig, over = {}) => {
  await r.up('mac', { sessions: [live('t1', { sessionId: T1, account: 'default', ...over })], handlers: ending(r) })
}

describe('gone waiters', () => {
  test('resolve at once when the session is not connected and when it goes', async () => {
    const clock = manualClock()
    const waiters = new GoneWaiters(clock)
    await waiters.wait('k', false)
    const pending = waiters.wait('k', true)
    waiters.settle('k')
    await pending
  })

  test('disposing rejects every waiter and clears its timer', async () => {
    const cleared: unknown[] = []
    const clock = { ...manualClock(), clearTimeout: (h: unknown) => void cleared.push(h) }
    const waiters = new GoneWaiters(clock)
    const a = rejection(waiters.wait('k', true))
    const b = rejection(waiters.wait('j', true))
    waiters.dispose()
    expect((await a).message).toContain('hub stopped')
    expect((await b).message).toContain('hub stopped')
    expect(cleared).toHaveLength(2)
    waiters.settle('k')
  })

  test('reject after exactly 15 000 ms and not before', async () => {
    const clock = manualClock()
    const waiters = new GoneWaiters(clock)
    let state = 'pending'
    const pending = waiters.wait('k', true).then(
      () => {
        state = 'gone'
      },
      () => {
        state = 'timeout'
      },
    )
    expect(SWITCH_STOP_TIMEOUT_MS).toBe(15_000)
    clock.advance(14_999)
    await Promise.resolve()
    expect(state).toBe('pending')
    clock.advance(1)
    await pending
    expect(state).toBe('timeout')
  })
})

eachStore('switching an idle hosted session stops it, waits for the bridge to go and resumes with the new account', async (env) => {
  const r = await controlRig(env)
  await idle(r)
  expect(await r.act(switchTo(r))).toEqual({ ok: true })
  await r.control.settled()
  expect(names(r)).toEqual(['isHosted', 'stop', 'resume'])
  expect(r.commands('mac', 'resume')[0]?.args).toEqual({ cwd: '/w/demo', provider: 'claude', sessionId: T1, accountId: 'ab12cd34' })
  expect(r.directory.accountOf(T1)).toBe('ab12cd34')
  expect(await r.store.settings.get('lastAccount.mac')).toBe('ab12cd34')
  expect(await sessionNotices(r)).toContainEqual({ code: 'switching', params: { account: 'work@x' } })
})

eachStore('a stop that never ends the bridge is reported after the wait and nothing resumes', async (env) => {
  const clock = manualClock()
  const r = await controlRig(env, { clock })
  await r.up('mac', { sessions: [live('t1', { sessionId: T1, account: 'default' })] })
  const result = r.act(switchTo(r))
  let done = false
  void result.then(() => {
    done = true
  })
  await until(() => {
    clock.advance(1_000)
    return done
  })
  expect(await result).toEqual({ ok: false, code: 'stop_failed' })
  expect(r.commands('mac', 'resume')).toEqual([])
  expect(r.directory.accountOf(T1)).toBe('default')
})

eachStore('a session in a plain terminal is never stopped and asks to be closed there', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: T1, account: 'default' })], handlers: { isHosted: () => ({ hosted: false }) } })
  expect(await r.act(switchTo(r))).toEqual({ ok: false, code: 'close_in_terminal' })
  expect(names(r)).toEqual(['isHosted'])
})

describe('busy sessions', () => {
  for (const status of ['busy', 'awaiting_permission', 'awaiting_answer'] as const) {
    eachStore(`a ${status} session is not stopped until the force button is pressed`, async (env) => {
      const r = await controlRig(env)
      await idle(r, { status })
      expect(await r.act(switchTo(r))).toEqual({ ok: true })
      expect(names(r)).toEqual(['isHosted'])
      const message = (await r.all('t1@mac')).find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'switch_busy'))
      expect(message?.blocks[0]).toEqual({ type: 'notice', code: 'switch_busy', params: { account: 'work@x' } })
      const button = message?.actions[0]?.[0]
      expect(button?.action).toEqual(switchTo(r, { force: true }))
      expect(button?.label).toEqual({ code: 'button_switch_anyway' })
      if (button === undefined) throw new Error('no force button')
      expect(await r.act(button.action)).toEqual({ ok: true })
      await r.control.settled()
      expect(names(r).slice(-2)).toEqual(['stop', 'resume'])
    })
  }
})

eachStore('without an account the session gets a picker of the other accounts', async (env) => {
  const r = await controlRig(env)
  await idle(r)
  expect(await r.act({ type: 'session.switchAccount', conversationId: r.conversation('t1@mac') })).toEqual({ ok: true })
  const message = (await r.all('t1@mac')).find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'switch_pick'))
  const buttons = message?.actions.flat() ?? []
  expect(buttons.map((b) => [b.label, b.action])).toEqual([
    [{ text: 'work@x' }, switchTo(r)],
    [{ code: 'button_cancel' }, { type: 'message.dismiss', messageId: message?.id ?? '' }],
  ])
  expect(names(r)).toEqual([])
  expect(await r.act({ type: 'message.dismiss', messageId: message?.id ?? '' })).toEqual({ ok: true })
  expect((await r.all('t1@mac')).some((m) => m.id === message?.id && m.deletedAt === undefined)).toBe(false)
})

eachStore('the same account, an unknown account, an offline machine and a provider without accounts are refused', async (env) => {
  const r = await controlRig(env)
  await idle(r)
  await r.up('srv', { sessions: [live('g1', { provider: 'unknown-provider', sessionId: 'gem0001' })] })
  expect(await r.act(switchTo(r, { accountId: 'default' }))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(switchTo(r, { accountId: 'zz' }))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act({ type: 'session.switchAccount', conversationId: r.conversation('g1@srv'), accountId: 'x' })).toEqual({
    ok: false,
    code: 'not_supported',
    params: { provider: 'unknown-provider' },
  })
  await r.down('mac')
  expect(await r.act(switchTo(r))).toEqual({ ok: false, code: 'offline' })
  expect(names(r)).toEqual([])
})

eachStore('an ended session resumes directly with the new account', async (env) => {
  const r = await controlRig(env)
  await idle(r)
  const conversationId = r.conversation('t1@mac')
  await r.down('mac')
  await r.up('mac')
  expect(await r.act({ type: 'session.switchAccount', conversationId, accountId: 'ab12cd34' })).toEqual({ ok: true })
  await r.control.settled()
  expect(names(r)).toEqual(['resume'])
  expect(r.commands('mac', 'resume')[0]?.args).toEqual({ cwd: '/w/demo', provider: 'claude', sessionId: T1, accountId: 'ab12cd34' })
})

eachStore('a failed switch launch keeps the old account and reports in the session conversation', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    sessions: [live('t1', { sessionId: T1, account: 'default' })],
    handlers: {
      ...ending(r),
      resume: () => {
        throw new Error('boom')
      },
    },
  })
  await r.act(switchTo(r))
  await r.control.settled()
  expect(r.directory.accountOf(T1)).toBe('default')
  expect((await sessionNotices(r)).map((n) => n.code)).toContain('launch_failed_on')
})

eachStore('a switch whose resume fails reopens the session on its previous account and reports the failure', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    sessions: [live('t1', { sessionId: T1, account: 'default' })],
    handlers: {
      ...ending(r),
      resume: (args) => {
        if (args.accountId === 'ab12cd34') throw new Error('boom')
        return undefined
      },
    },
  })
  await r.act(switchTo(r))
  await r.control.settled()
  expect(r.commands('mac', 'resume').map((c) => (c.args as { accountId: string }).accountId)).toEqual(['ab12cd34', 'default'])
  expect(r.directory.accountOf(T1)).toBe('default')
  expect((await sessionNotices(r)).map((n) => n.code)).toContain('launch_failed_on')
})

eachStore('a switch whose resume and fallback both fail still reports once', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    sessions: [live('t1', { sessionId: T1, account: 'default' })],
    handlers: {
      ...ending(r),
      resume: () => {
        throw new Error('boom')
      },
    },
  })
  await r.act(switchTo(r))
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toHaveLength(2)
  expect((await sessionNotices(r)).filter((n) => n.code === 'launch_failed_on')).toHaveLength(1)
})

eachStore('a resume tap between the stop and the new launch never reopens the old account', async (env) => {
  const r = await controlRig(env)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await r.up('mac', {
    sessions: [live('t1', { sessionId: T1, account: 'default' })],
    handlers: {
      stop: async () => {
        await held
        r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('t1', { sessionId: T1, connected: false, status: 'ended' }) } })
      },
    },
  })
  const result = r.act(switchTo(r))
  await until(() => r.commands('mac', 'stop').length === 1)
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: T1 })
  await r.act(switchTo(r))
  release()
  await result
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toHaveLength(1)
  expect(r.commands('mac', 'resume')[0]?.args).toMatchObject({ accountId: 'ab12cd34' })
  expect(r.commands('mac', 'stop')).toHaveLength(1)
})

const remove = (over: Record<string, unknown> = {}): Action => ({
  type: 'account.remove',
  machineId: 'mac',
  provider: 'claude',
  accountId: 'ab12cd34',
  confirm: true,
  ...over,
})

eachStore('removing an account asks first and only then logs it out', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(remove({ confirm: false }))).toEqual({ ok: true })
  expect(r.commands('mac', 'accountRemove')).toEqual([])
  const [message] = await r.control_()
  expect(message?.blocks).toEqual([{ type: 'notice', code: 'remove_confirm', params: { account: 'work@x' } }])
  const yes = message?.actions[0]?.[0]
  expect(yes?.action).toEqual(remove())
  expect(yes?.label).toEqual({ code: 'button_remove' })
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  expect(await r.act(remove())).toEqual({ ok: true })
  expect(r.commands('mac', 'accountRemove')).toEqual([{ name: 'accountRemove', args: { accountId: 'ab12cd34' } }])
  expect(await r.store.settings.get('lastAccount.mac')).toBeUndefined()
})

eachStore('the default account, an unknown account, an offline machine and a provider without accounts cannot be removed', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(remove({ accountId: 'default' }))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(remove({ accountId: 'zz' }))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(remove({ machineId: 'srv' }))).toEqual({ ok: false, code: 'offline' })
  expect(await r.act(remove({ provider: 'unknown-provider' }))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'unknown-provider' } })
  expect(r.commands('mac', 'accountRemove')).toEqual([])
})

eachStore('removal is refused while a live session uses the account, also without a known session id', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: T1, account: 'ab12cd34' })] })
  expect(await r.act(remove())).toEqual({ ok: false, code: 'close_sessions_first' })
  const plain = await controlRig(env)
  await plain.up('mac', { sessions: [live('t2', { account: 'ab12cd34' })] })
  expect(await plain.act(remove())).toEqual({ ok: false, code: 'close_sessions_first' })
  const other = await controlRig(env)
  await other.up('mac')
  await other.up('srv', { sessions: [live('t3', { sessionId: 'srv0001', account: 'ab12cd34' })] })
  expect(await other.act(remove())).toEqual({ ok: true })
  expect(other.commands('mac', 'accountRemove')).toHaveLength(1)
})

eachStore('a failed logout keeps the account and a missing account is stale', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { handlers: { accountRemove: () => ({ result: 'logout_failed' }) } })
  expect(await r.act(remove())).toEqual({ ok: false, code: 'logout_failed' })
  const missing = await controlRig(env)
  await missing.up('mac', { handlers: { accountRemove: () => ({ result: 'missing' }) } })
  expect(await missing.act(remove())).toEqual({ ok: false, code: 'action_stale' })
})

const GEMINI = { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, usage: true, login: true } }
const GEMINI_ACCOUNTS = [
  { provider: 'gemini', id: 'default', isDefault: true, loggedIn: true },
  { provider: 'gemini', id: 'e5f6a7b8', isDefault: false, email: 'b@example.com', loggedIn: true },
]
const G1 = 'gem00001'

const upGemini = (r: ControlRig, sessions: ReturnType<typeof live>[] = [], handlers: CommandHandlers = {}) =>
  r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI], providerAccounts: GEMINI_ACCOUNTS, sessions, handlers })

const geminiSession = () => live('g1', { provider: 'gemini', sessionId: G1, account: 'default' })

const switchGemini = (r: ControlRig, over: Record<string, unknown> = {}): Action => ({
  type: 'session.switchAccount',
  conversationId: r.conversation('g1@mac'),
  ...over,
})

eachStore('switch picker lists only accounts of the session provider', async (env) => {
  const r = await controlRig(env)
  await upGemini(r, [geminiSession()])
  expect(await r.act(switchGemini(r))).toEqual({ ok: true })
  const message = (await r.all('g1@mac')).find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'switch_pick'))
  expect(message?.actions.flat().map((b) => b.label)).toEqual([{ text: 'b@example.com' }, { code: 'button_cancel' }])
})

eachStore('switching a gemini session stops it and resumes it on the new account', async (env) => {
  const r = await controlRig(env)
  const ended = {
    stop: () =>
      r.agents.mac?.send({
        type: 'sessionEvent',
        event: { kind: 'bridge', session: live('g1', { provider: 'gemini', sessionId: G1, connected: false, status: 'ended' }) },
      }) as undefined,
  }
  await upGemini(r, [geminiSession()], ended)
  expect(await r.act(switchGemini(r, { accountId: 'e5f6a7b8' }))).toEqual({ ok: true })
  await r.control.settled()
  expect(names(r)).toEqual(['isHosted', 'stop', 'resume'])
  expect(r.commands('mac', 'resume')[0]?.args).toEqual({ cwd: '/w/demo', provider: 'gemini', sessionId: G1, accountId: 'e5f6a7b8' })
  expect(await r.store.settings.get('lastAccount.mac.gemini')).toBe('e5f6a7b8')
  expect(await r.store.settings.get('lastAccount.mac')).toBeUndefined()
})

eachStore('switching a stored gemini session resumes it through its provider and never sends switchAccount', async (env) => {
  const r = await controlRig(env)
  await upGemini(r, [geminiSession()])
  const conversationId = r.conversation('g1@mac')
  await r.down('mac')
  await upGemini(r)
  expect(await r.act({ type: 'session.switchAccount', conversationId, accountId: 'e5f6a7b8' })).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac').map((c) => c.name)).not.toContain('switchAccount')
  expect(names(r)).toEqual(['resume'])
  expect(r.commands('mac', 'resume')[0]?.args).toEqual({ cwd: '/w/demo', provider: 'gemini', sessionId: G1, accountId: 'e5f6a7b8' })
})

eachStore('removing a gemini account forgets only its own last-account setting', async (env) => {
  const r = await controlRig(env)
  await upGemini(r)
  await r.store.settings.set('lastAccount.mac.gemini', 'e5f6a7b8')
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  expect(await r.act(remove({ provider: 'gemini', accountId: 'e5f6a7b8' }))).toEqual({ ok: true })
  expect(await r.store.settings.get('lastAccount.mac.gemini')).toBeUndefined()
  expect(await r.store.settings.get('lastAccount.mac')).toBe('ab12cd34')
})
