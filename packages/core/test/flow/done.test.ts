import { expect } from 'bun:test'
import type { SessionInfo } from '@scherff/protocol'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { extension, flowRig, snap } from './support'
import type { FlowRig } from './support'

const ACCOUNTS = [
  { id: 'h1', email: 'me@home.com', isDefault: true },
  { id: 'h2', email: 'work@corp.com', isDefault: false },
]

async function started(env: Parameters<typeof flowRig>[0], session: SessionInfo, accounts = ACCOUNTS): Promise<FlowRig> {
  const r = await flowRig(env)
  r.connect('mac', [session], { accounts, favorites: [{ label: 'demo', path: '/w/demo' }] })
  await until(() => r.directory.get(`${session.tag}@mac`)?.conversationId !== undefined)
  return r
}

const actionsOf = async (r: FlowRig, key: string) => (await r.messages(key)).flatMap((m) => m.actions.flat().map((b) => b.action.type))

eachStore('stop posts the done message with a context block, then the held delivery in the same queue', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A }))
  const log: string[] = []
  let seenAtDelivery = -1
  r.flow.extend(
    extension(log, {
      afterDone: async (s) => {
        seenAtDelivery = (await r.messages(s.key)).length
        log.push('afterDone')
      },
    }),
  )
  await r.mirror('mac', 't1', [{ kind: 'text', text: 'final words' }])
  await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, contextUsed: 50, contextLimit: 200 }))
  await r.flow.settled()
  const blocks = await r.blocks('t1@mac')
  expect(blocks).toEqual([
    [{ type: 'markdown', text: 'final words' }],
    [
      { type: 'notice', code: 'done' },
      { type: 'context', used: 50, limit: 200 },
    ],
  ])
  expect(log).toEqual(['afterDone'])
  expect(seenAtDelivery).toBe(2)
})

eachStore('the done message is loud only in away mode and offers compact when the context is nearly full', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A }))
  const full = snap('t1', { sessionId: SID_A, contextUsed: 190, contextLimit: 200 })
  await r.hook('mac', 't1', 'Stop', {}, full)
  await r.flow.settled()
  await r.store.settings.setMode('away')
  await r.hook('mac', 't1', 'Stop', {}, full)
  await r.flow.settled()
  const messages = await r.messages('t1@mac')
  expect(messages.map((m) => m.notify)).toEqual([false, true])
  expect(await actionsOf(r, 't1@mac')).toEqual(['session.switchAccount', 'session.compact', 'session.switchAccount', 'session.compact'])
  const compact = messages[0]?.actions.flat().find((b) => b.action.type === 'session.compact')
  expect(compact?.label).toEqual({ code: 'button_compact' })
})

eachStore('a provider without the capabilities gets a bare done message and no alerts', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, provider: 'unknown-provider', contextUsed: 190, contextLimit: 200 }))
  await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, provider: 'unknown-provider', contextUsed: 190, contextLimit: 200 }))
  await r.mirror('mac', 't1', [
    { kind: 'limit', id: 'u1' },
    { kind: 'too_long', id: 'u2' },
  ])
  await r.flow.onRollover('mac', 't1', 'next')
  await r.flow.settled()
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'notice', code: 'done' }], [{ type: 'notice', code: 'context_full' }]])
  expect(await actionsOf(r, 't1@mac')).toEqual([])
  expect((await r.store.conversations.list())[0]?.status).toBe('open')
})

eachStore('quota notice comes once per limit id and offers the switch only with more than one account', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, account: 'h2' }))
  await r.store.settings.setMirror('text')
  await r.mirror('mac', 't1', [{ kind: 'limit', id: 'u1' }])
  await r.mirror('mac', 't1', [{ kind: 'limit', id: 'u1' }])
  await r.mirror('mac', 't1', [{ kind: 'limit', id: 'u2' }])
  expect(await r.blocks('t1@mac')).toEqual([
    [{ type: 'notice', code: 'quota_full', params: { account: 'work@corp.com' } }],
    [{ type: 'notice', code: 'quota_full', params: { account: 'work@corp.com' } }],
  ])
  const first = (await r.messages('t1@mac'))[0]
  expect(first?.actions.flat().map((b) => [b.action.type, b.label])).toEqual([['session.switchAccount', { code: 'button_switch_account' }]])
  const single = await started(env, snap('t2', { sessionId: SID_B }), [{ id: 'h1', email: 'me@home.com', isDefault: true }])
  await single.mirror('mac', 't2', [{ kind: 'limit', id: 'u9' }])
  expect(await single.blocks('t2@mac')).toEqual([[{ type: 'notice', code: 'quota_full', params: { account: 'me@home.com' } }]])
  expect(await actionsOf(single, 't2@mac')).toEqual([])
})

eachStore('too long marks the session idle, posts context_full with compact once and tells the held queue', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, status: 'busy' }))
  const log: string[] = []
  r.flow.extend(extension(log))
  await r.store.settings.setMode('away')
  await r.mirror('mac', 't1', [{ kind: 'too_long', id: 'x1' }])
  await r.mirror('mac', 't1', [{ kind: 'too_long', id: 'x1' }])
  expect(r.session('t1@mac').status).toBe('idle')
  const messages = await r.messages('t1@mac')
  expect(messages.map((m) => m.blocks)).toEqual([[{ type: 'notice', code: 'context_full' }]])
  expect(messages[0]?.notify).toBe(true)
  expect(messages[0]?.actions.flat().map((b) => b.action.type)).toEqual(['session.compact'])
  expect(log).toEqual(['tooLong t1@mac', 'tooLong t1@mac'])
})

eachStore('a rollover posts the notice and then closes the conversation', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A }))
  const conversationId = r.session('t1@mac').conversationId ?? ''
  const seen: string[] = []
  const stop = r.bus.subscribe(0, (e) => {
    if (e.type === 'message.created' || e.type === 'conversation.closed') seen.push(e.type)
  })
  await r.flow.onRollover('mac', 't1', 'second part')
  await until(() => seen.includes('conversation.closed'))
  stop()
  expect(await r.blocks('t1@mac')).toEqual([[{ type: 'notice', code: 'rolled_over', params: { title: 'second part' } }]])
  expect(seen.slice(-2)).toEqual(['message.created', 'conversation.closed'])
  expect((await r.store.conversations.get(conversationId))?.status).toBe('closed')
})

eachStore('an offline machine posts machine_offline with handoff buttons for online machines holding the same folder', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A }))
  r.connect('srv', [], { favorites: [{ label: 'demo', path: '/srv/demo' }] })
  const log: string[] = []
  r.flow.extend(extension(log))
  r.agents.mac?.conn.close(1000, 'bye')
  await until(() => !r.links.isOnline('mac'))
  await until(async () => (await r.messages('t1@mac')).length === 1)
  const message = (await r.messages('t1@mac'))[0]
  expect(message?.blocks).toEqual([{ type: 'notice', code: 'machine_offline', params: { machine: 'MacBook' } }])
  expect(message?.notify).toBe(false)
  const button = message?.actions.flat()[0]
  expect(button?.action).toMatchObject({ type: 'session.handoff', target: 'srv', conversationId: r.session('t1@mac').conversationId })
  expect(button?.label).toEqual({ code: 'handoff_button', params: { name: 'Server' } })
  expect(log.filter((l) => l.endsWith('t1@mac'))).toEqual(['offline t1@mac', 'ended t1@mac'])
})

eachStore('an offline machine with no mapped folder, or a provider without handoff, posts nothing', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A }))
  r.connect('srv', [], { favorites: [{ label: 'blog', path: '/srv/blog' }] })
  r.agents.mac?.conn.close(1000, 'bye')
  await until(() => !r.links.isOnline('mac'))
  await r.flow.settled()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(await r.messages('t1@mac')).toEqual([])
})

eachStore('a provider without handoff gets no handoff buttons when its machine goes offline', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, provider: 'unknown-provider' }))
  r.connect('srv', [], { favorites: [{ label: 'demo', path: '/srv/demo' }] })
  r.agents.mac?.conn.close(1000, 'bye')
  await until(() => !r.links.isOnline('mac'))
  await r.flow.settled()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(await r.messages('t1@mac')).toEqual([])
})

eachStore('the quota notice does not offer continue with', async (env) => {
  const r = await started(env, snap('t1', { sessionId: SID_A, account: 'h2' }))
  await r.store.settings.setMirror('text')
  await r.mirror('mac', 't1', [{ kind: 'limit', id: 'u1' }])
  const first = (await r.messages('t1@mac'))[0]
  expect(first?.actions.flat().map((b) => b.action.type)).toEqual(['session.switchAccount'])
})
