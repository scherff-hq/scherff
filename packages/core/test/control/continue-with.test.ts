import type { CommandHandlers } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig, live } from './support'
import type { ControlRig } from './support'

const GEMINI = { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false, rollover: true } }
const PLAIN = { id: 'plain', label: 'Plain', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false, rollover: false } }
const REPLY: CommandHandlers = { rolloverStart: () => undefined }

const upWith = (r: ControlRig, over: Record<string, unknown> = {}, session = live('t1', { account: 'default', status: 'idle' })) =>
  r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI], sessions: [session], handlers: REPLY, ...over })

const continueWith = (r: ControlRig, over: Record<string, unknown> = {}): Action => ({
  type: 'session.continueWith',
  conversationId: r.conversation('t1@mac'),
  ...over,
})

const lastButtons = async (r: ControlRig, code: string) => {
  const message = (await r.all('t1@mac')).find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === code))
  return message?.actions.flat() ?? []
}

const withoutCancel = <T extends { label: unknown }>(buttons: T[]): T[] =>
  buttons.filter((b) => JSON.stringify(b.label) !== JSON.stringify({ code: 'button_cancel' }))

eachStore('without a provider it lists the other providers and accounts', async (env) => {
  const r = await controlRig(env)
  await upWith(r)
  expect(await r.act(continueWith(r))).toEqual({ ok: true })
  const all = await lastButtons(r, 'continue_pick')
  expect(all.at(-1)?.label).toEqual({ code: 'button_cancel' })
  const buttons = withoutCancel(all)
  expect(buttons.map((b) => b.label)).toEqual([{ text: 'Claude · work@x' }, { text: 'Gemini' }])
  expect(buttons.map((b) => b.action)).toEqual([
    { type: 'session.continueWith', conversationId: r.conversation('t1@mac'), provider: 'claude', accountId: 'ab12cd34' },
    { type: 'session.continueWith', conversationId: r.conversation('t1@mac'), provider: 'gemini' },
  ])
})

eachStore('the current provider and account are not offered', async (env) => {
  const r = await controlRig(env)
  await upWith(r, {}, live('t1', { account: 'ab12cd34', status: 'idle' }))
  await r.act(continueWith(r))
  const buttons = withoutCancel(await lastButtons(r, 'continue_pick'))
  expect(buttons.map((b) => b.label)).toEqual([{ text: 'Claude · me@x' }, { text: 'Gemini' }])
  const alone = await controlRig(env)
  await alone.up('mac', { sessions: [live('t1', { account: 'default', status: 'idle' })], accounts: [{ id: 'default', isDefault: true, email: 'me@x' }] })
  expect(await alone.act(continueWith(alone))).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('without a mode it asks replace or beside', async (env) => {
  const r = await controlRig(env)
  await upWith(r)
  expect(await r.act(continueWith(r, { provider: 'gemini' }))).toEqual({ ok: true })
  const all = await lastButtons(r, 'continue_mode')
  expect(all.at(-1)?.label).toEqual({ code: 'button_cancel' })
  const buttons = withoutCancel(all)
  expect(buttons.map((b) => b.label)).toEqual([{ code: 'button_continue_replace' }, { code: 'button_continue_beside' }])
  expect(buttons.map((b) => b.action)).toEqual([
    { type: 'session.continueWith', conversationId: r.conversation('t1@mac'), provider: 'gemini', mode: 'replace' },
    { type: 'session.continueWith', conversationId: r.conversation('t1@mac'), provider: 'gemini', mode: 'beside' },
  ])
  expect(r.commands('mac', 'rolloverStart')).toHaveLength(0)
})

eachStore('replace sends rolloverStart with keep false', async (env) => {
  const r = await controlRig(env)
  await upWith(r)
  expect(await r.act(continueWith(r, { provider: 'gemini', mode: 'replace' }))).toEqual({ ok: true })
  expect(r.commands('mac', 'rolloverStart').map((c) => c.args)).toEqual([{ tag: 't1', provider: 'gemini', keep: false }])
  const started = (await r.all('t1@mac')).flatMap((m) => m.blocks).find((b) => b.type === 'notice' && b.code === 'continue_started')
  expect(started).toEqual({ type: 'notice', code: 'continue_started', params: { provider: 'Gemini' } })
})

eachStore('beside sends keep true and an account when the target has one', async (env) => {
  const r = await controlRig(env)
  await upWith(r)
  await r.act(continueWith(r, { provider: 'claude', accountId: 'ab12cd34', mode: 'beside' }))
  expect(r.commands('mac', 'rolloverStart').map((c) => c.args)).toEqual([{ tag: 't1', provider: 'claude', accountId: 'ab12cd34', keep: true }])
})

eachStore('a busy session is refused', async (env) => {
  const r = await controlRig(env)
  await upWith(r, {}, live('t1', { account: 'default', status: 'busy' }))
  expect(await r.act(continueWith(r, { provider: 'gemini', mode: 'replace' }))).toEqual({ ok: false, code: 'session_busy' })
  expect(r.commands('mac', 'rolloverStart')).toHaveLength(0)
})

eachStore('a provider without rollover is refused as source and as target', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    providers: [CLAUDE_PROVIDER, PLAIN],
    sessions: [live('t1', { provider: 'plain', status: 'idle' })],
    handlers: REPLY,
  })
  expect(await r.act(continueWith(r))).toEqual({ ok: false, code: 'not_supported', params: { provider: 'plain' } })
  const target = await controlRig(env)
  await target.up('mac', { providers: [CLAUDE_PROVIDER, PLAIN], sessions: [live('t1', { account: 'default', status: 'idle' })], handlers: REPLY })
  expect(await target.act(continueWith(target, { provider: 'plain', mode: 'replace' }))).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('a failing agent leaves the conversation open and reports the refusal', async (env) => {
  const r = await controlRig(env)
  await upWith(r, {
    handlers: {
      rolloverStart: () => {
        throw new Error('boom')
      },
    },
  })
  const result = await r.act(continueWith(r, { provider: 'gemini', mode: 'replace' }))
  expect(result).toEqual({ ok: false, code: 'internal' })
  const started = (await r.all('t1@mac')).flatMap((m) => m.blocks).find((b) => b.type === 'notice' && b.code === 'continue_started')
  expect(started).toBeUndefined()
})

eachStore('accounts that are not logged in are not offered', async (env) => {
  const r = await controlRig(env)
  await upWith(r, {
    accounts: [
      { id: 'default', isDefault: true, email: 'me@x' },
      { id: 'ab12cd34', isDefault: false, email: 'work@x', loggedIn: false },
    ],
  })
  await r.act(continueWith(r))
  const buttons = withoutCancel(await lastButtons(r, 'continue_pick'))
  expect(buttons.map((b) => b.label)).toEqual([{ text: 'Gemini' }])
})

eachStore('when the current account is unknown the same provider is not offered', async (env) => {
  const r = await controlRig(env)
  await upWith(
    r,
    {
      accounts: [
        { id: 'one', isDefault: false, email: 'one@x' },
        { id: 'two', isDefault: false, email: 'two@x' },
      ],
    },
    live('t1', { status: 'idle' }),
  )
  await r.act(continueWith(r))
  const buttons = withoutCancel(await lastButtons(r, 'continue_pick'))
  expect(buttons.map((b) => b.label)).toEqual([{ text: 'Gemini' }])
})

eachStore('cancel removes the picker message and leaves the session alone', async (env) => {
  const r = await controlRig(env)
  await upWith(r)
  await r.act(continueWith(r))
  const picker = (await r.all('t1@mac')).find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'continue_pick'))
  const cancel = picker?.actions.flat().at(-1)
  expect(cancel?.action).toEqual({ type: 'message.dismiss', messageId: picker?.id ?? '' })
  expect(await r.act(cancel?.action ?? continueWith(r))).toEqual({ ok: true })
  const after = await r.all('t1@mac')
  expect(after.find((m) => m.id === picker?.id)?.deletedAt).toBeDefined()
  expect(r.commands('mac', 'rolloverStart')).toHaveLength(0)
})
