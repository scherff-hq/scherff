import { expect } from 'bun:test'
import { permissionDataSchema } from '../../src/interact/interaction-store'
import { snap } from '../flow/support'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { interactRig, noticeCodes, PANE, permissionBlock, permissionRequest, settle } from './support'
import type { InteractRig } from './support'

const ALLOW = { optionId: 'a1', name: 'Allow', kind: 'allow_once' } as const
const ALWAYS = { optionId: 'a2', name: 'Allow for this session', kind: 'allow_always' } as const
const REJECT = { optionId: 'r1', name: 'Reject', kind: 'reject_once' } as const

const gemini = (tag: string, sessionId = SID_A) => snap(tag, { sessionId, provider: 'gemini', pane: PANE })

const request = async (r: InteractRig, key: string, id = 'r1', options: (typeof ALLOW)[] | readonly object[] = [ALLOW, ALWAYS, REJECT]) => {
  await r.flow.onPermission(r.session(key), permissionRequest(id, { options: [...options] as never }))
  await settle(r)
}

const always = (r: InteractRig, permissionId: string) => r.interactions.actions['permission.always']?.({ type: 'permission.always', permissionId })

const toggle = (r: InteractRig, conversationId: string, on: boolean) =>
  r.interactions.actions['session.autoAccept']?.({ type: 'session.autoAccept', conversationId: conversationId, on })

const started = async (env: Parameters<typeof interactRig>[0], tags = ['t1']) => {
  const r = await interactRig(env)
  await r.start(
    'mac',
    tags.map((tag, at) => gemini(tag, at === 0 ? SID_A : SID_B)),
  )
  return r
}

eachStore('a card with provider options gets an always accept button after the option buttons and a card without options does not', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  const [message] = await r.all('t1@mac')
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(message?.actions[0]?.map((b) => b.label)).toEqual([{ text: 'Allow' }, { text: 'Reject' }, { code: 'button_always_accept' }])
  expect(message?.actions[0]?.at(-1)?.action).toEqual({ type: 'permission.always', permissionId })
  await r.flow.onPermission(r.session('t1@mac'), permissionRequest('plain'))
  await settle(r)
  const plain = (await r.all('t1@mac')).at(-1)
  expect(plain?.actions[0]?.map((b) => b.label)).toEqual([{ code: 'button_allow' }, { code: 'button_deny' }])
})

eachStore('a card whose options have no allow once gets no always accept button', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', 'r1', [ALWAYS, REJECT])
  const [message] = await r.all('t1@mac')
  expect(message?.actions[0]?.map((b) => b.label)).not.toContainEqual({ code: 'button_always_accept' })
})

eachStore('pressing always accept allows this request with the allow once option, turns the mode on and posts one notice', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await always(r, permissionId)).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r1', behavior: 'allow', optionId: 'a1' } }])
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'allowed', chosen: 'Allow' })
  expect(await r.store.settings.autoAccept(r.conversation('t1@mac'))).toBe(true)
  expect(await noticeCodes(r, 't1@mac')).toEqual(['auto_accept_on'])
  expect(await always(r, permissionId)).toEqual({ ok: false, code: 'action_stale' })
  expect(await noticeCodes(r, 't1@mac')).toEqual(['auto_accept_on'])
})

eachStore('with the mode on a request is allowed at once with allow once, no card, no notification and the session turns busy', async (env) => {
  const r = await started(env)
  await r.store.settings.setAutoAccept(r.conversation('t1@mac'), true)
  await r.store.settings.setMode('away')
  await request(r, 't1@mac', 'r7')
  expect(r.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r7', behavior: 'allow', optionId: 'a1' } }])
  expect(await r.all('t1@mac')).toEqual([])
  expect(await r.store.interactions.all()).toEqual([])
  expect(r.session('t1@mac').status).toBe('busy')
})

eachStore('with the mode on a request without an allow once option still shows its card', async (env) => {
  const r = await started(env)
  await r.store.settings.setAutoAccept(r.conversation('t1@mac'), true)
  await request(r, 't1@mac', 'r1', [ALWAYS, REJECT])
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'open' })
})

eachStore('with the mode on a request without options still shows its card', async (env) => {
  const r = await started(env)
  await r.store.settings.setAutoAccept(r.conversation('t1@mac'), true)
  await r.flow.onPermission(r.session('t1@mac'), permissionRequest('r1'))
  await settle(r)
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'open' })
})

eachStore('when the automatic verdict command fails the card is shown and the failure is logged', async (env) => {
  const r = await interactRig(env)
  await r.start('mac', [gemini('t1')], {
    verdict: () => {
      throw new Error('boom')
    },
  })
  await r.store.settings.setAutoAccept(r.conversation('t1@mac'), true)
  await request(r, 't1@mac')
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'open' })
  const [stored] = await r.store.interactions.all()
  expect(permissionDataSchema.parse(JSON.parse(stored?.data ?? '{}')).requestId).toBe('r1')
  expect(r.logged.length).toBeGreaterThan(0)
})

eachStore('the mode belongs to one conversation only', async (env) => {
  const r = await started(env, ['t1', 't2'])
  await r.store.settings.setAutoAccept(r.conversation('t1@mac'), true)
  await request(r, 't2@mac')
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await permissionBlock(r, 't2@mac')).toMatchObject({ state: 'open' })
})

eachStore('the mode survives a hub restart and is off by default', async (env) => {
  const r = await started(env)
  const id = r.conversation('t1@mac')
  expect(await r.store.settings.autoAccept(id)).toBe(false)
  await toggle(r, id, true)
  const again = await interactRig(env)
  expect(await again.store.settings.autoAccept(id)).toBe(true)
})

eachStore('switching on through the session action answers every open permission of that conversation and posts a notice', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  const id = r.conversation('t1@mac')
  expect(await toggle(r, id, true)).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')).toHaveLength(1)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'allowed' })
  expect(await noticeCodes(r, 't1@mac')).toEqual(['auto_accept_on'])
  expect(await toggle(r, id, true)).toEqual({ ok: true })
  expect(await noticeCodes(r, 't1@mac')).toEqual(['auto_accept_on'])
})

eachStore('the notice that the mode is on carries a button that turns it off', async (env) => {
  const r = await started(env)
  const id = r.conversation('t1@mac')
  await toggle(r, id, true)
  const button = (await r.all('t1@mac')).at(-1)?.actions[0]?.[0]
  expect(button?.label).toEqual({ code: 'button_auto_accept_off' })
  expect(button?.action).toEqual({ type: 'session.autoAccept', conversationId: id, on: false })
})

eachStore('switching off posts a notice and the next request shows a card again', async (env) => {
  const r = await started(env)
  const id = r.conversation('t1@mac')
  await toggle(r, id, true)
  await toggle(r, id, false)
  expect(await noticeCodes(r, 't1@mac')).toEqual(['auto_accept_on', 'auto_accept_off'])
  expect(await r.store.settings.autoAccept(id)).toBe(false)
  await request(r, 't1@mac')
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'open' })
})

eachStore('the session action is not supported for Claude sessions and stale for unknown conversations', async (env) => {
  const r = await interactRig(env)
  await r.start('mac', [snap('c1', { sessionId: SID_A, pane: PANE })])
  expect(await toggle(r, r.conversation('c1@mac'), true)).toMatchObject({ ok: false, code: 'not_supported' })
  expect(await r.store.settings.autoAccept(r.conversation('c1@mac'))).toBe(false)
  expect(await toggle(r, '01ARZ3NDEKTSV4RRFFQ69G5FAV', true)).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('a dashboard refresh is requested whenever the mode changes', async (env) => {
  const r = await started(env)
  let changes = 0
  r.interactions.onAutoAcceptChange(() => {
    changes += 1
  })
  const id = r.conversation('t1@mac')
  await toggle(r, id, true)
  await toggle(r, id, false)
  expect(changes).toBe(2)
})
