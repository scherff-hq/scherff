import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { extension, flowRig, request, snap } from './support'
import type { FlowRig } from './support'

async function started(env: Parameters<typeof flowRig>[0], tags: [string, string][] = [['t1', SID_A]]): Promise<FlowRig> {
  const r = await flowRig(env)
  r.connect(
    'mac',
    tags.map(([tag, sessionId]) => snap(tag, { sessionId })),
  )
  await until(() => tags.every(([tag]) => r.directory.get(`${tag}@mac`)?.conversationId !== undefined))
  return r
}

const hookMessage = (tag: string, hookId: string, name: string, extra: Record<string, unknown> = {}) => ({
  type: 'sessionEvent' as const,
  event: { kind: 'hook' as const, hookId, hook: { tag, hook_event_name: name, session_id: `sess-${tag}`, cwd: '/w/demo', ...extra } },
})

const replies = (received: unknown[]) => received.filter((m) => (m as { type: string }).type === 'hookReply')

eachStore('a hook with a hookId always gets a reply: empty for plain hooks, the extension answer, empty after an error and for unknown tags', async (env) => {
  const r = await started(env)
  const agent = r.agents.mac
  r.flow.extend({
    onHook: (_s, hook) => {
      if (hook.hook_event_name === 'Boom') throw new Error('extension failed')
      return Promise.resolve(hook.hook_event_name === 'Ask' ? { answer: 1 } : undefined)
    },
  })
  for (const [id, tag, name] of [
    ['h1', 't1', 'UserPromptSubmit'],
    ['h2', 't1', 'Ask'],
    ['h3', 't1', 'Boom'],
    ['h4', 'zz', 'Stop'],
  ] as const)
    agent?.send(hookMessage(tag, id, name))
  await until(() => replies(agent?.received ?? []).length === 4)
  const byId = Object.fromEntries(replies(agent?.received ?? []).map((m) => [(m as { hookId: string }).hookId, (m as { response: unknown }).response]))
  expect(byId).toEqual({ h1: {}, h2: { answer: 1 }, h3: {}, h4: {} })
  expect(r.logged.length).toBeGreaterThan(0)
})

eachStore('a hook without a hookId gets no reply and a Stop on the wire posts done', async (env) => {
  const r = await started(env)
  const agent = r.agents.mac
  agent?.send({ type: 'sessionEvent', event: { kind: 'hook', hook: { tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/w/demo' } } })
  await until(async () => (await r.messages('t1@mac')).length === 1)
  expect(replies(agent?.received ?? [])).toEqual([])
})

eachStore('a resumed session start posts one recap per session id, startup and empty recaps post nothing', async (env) => {
  const r = await started(env)
  const recap = { prompt: 'fix this', reply: 'done with **it**' }
  await r.hook('mac', 't1', 'SessionStart', { source: 'startup' }, undefined, recap)
  await r.hook('mac', 't1', 'SessionStart', { source: 'resume', session_id: 'other' }, undefined, {})
  await r.hook('mac', 't1', 'SessionStart', { source: 'resume', agent_id: 'sub' }, undefined, recap)
  await r.flow.settled()
  expect(await r.messages('t1@mac')).toEqual([])
  await r.hook('mac', 't1', 'SessionStart', { source: 'resume' }, undefined, recap)
  await r.hook('mac', 't1', 'SessionStart', { source: 'resume' }, undefined, { prompt: 'later' })
  await r.flow.settled()
  const messages = await r.messages('t1@mac')
  expect(messages.map((m) => [m.author.kind, m.blocks, m.notify])).toEqual([
    ['system', [{ type: 'notice', code: 'recap' }], false],
    ['user', [{ type: 'markdown', text: 'fix this' }], false],
    ['session', [{ type: 'markdown', text: 'done with **it**' }], false],
  ])
})

eachStore('the recap of the same session id on another machine is a separate recap', async (env) => {
  const r = await started(env)
  r.connect('srv', [snap('t1', { sessionId: SID_B })])
  await until(() => r.directory.get('t1@srv')?.conversationId !== undefined)
  const recap = { reply: 'hello' }
  await r.hook('mac', 't1', 'SessionStart', { source: 'resume' }, undefined, recap)
  await r.hook('mac', 't1', 'SessionStart', { source: 'resume' }, undefined, recap)
  await r.hook('srv', 't1', 'SessionStart', { source: 'resume' }, undefined, recap)
  await r.flow.settled()
  expect((await r.messages('t1@mac')).length).toBe(2)
  expect((await r.messages('t1@srv')).length).toBe(2)
})

eachStore('a hook snapshot retitles the conversation once, without extra events when nothing changed', async (env) => {
  const r = await started(env)
  const id = r.session('t1@mac').conversationId ?? ''
  const events: string[] = []
  await r.flow.settled()
  const stop = r.bus.subscribe(await r.store.events.last(), (e) => {
    if (e.type === 'conversation.updated') events.push(e.conversation.title)
  })
  const named = snap('t1', { sessionId: SID_A, conversationTitle: 'weekly report' })
  await r.hook('mac', 't1', 'PostToolUse', {}, named)
  await r.hook('mac', 't1', 'PostToolUse', {}, named)
  await until(() => events.length === 1)
  await new Promise((resolve) => setTimeout(resolve, 30))
  stop()
  expect(events).toEqual(['weekly report'])
  expect((await r.store.conversations.get(id))?.title).toBe('weekly report')
})

eachStore('a peer connecting never retitles another conversation', async (env) => {
  const r = await started(env)
  const titleOf = async () => (await r.store.conversations.get(r.session('t1@mac').conversationId ?? ''))?.title
  const before = await titleOf()
  await r.flow.settled()
  const seen: string[] = []
  const stop = r.bus.subscribe(await r.store.events.last(), (e) => {
    if (e.type === 'conversation.updated') seen.push(e.conversation.title)
  })
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t2', { sessionId: SID_B }) } })
  await until(() => r.directory.get('t2@mac')?.conversationId !== undefined)
  await r.flow.settled()
  stop()
  expect(await titleOf()).toBe(before)
  expect(seen).toEqual([])
})

eachStore('hooks and bridge events of a stale copy are ignored and tell the extension once per event', async (env) => {
  const r = await started(env)
  const log: string[] = []
  r.flow.extend({
    ...extension(log),
    onHook: () => {
      log.push('hook')
      return Promise.resolve(undefined)
    },
    onStale: (s) => {
      log.push(`stale ${s.key}`)
      return Promise.resolve()
    },
  })
  r.connect('srv', [snap('s', { sessionId: SID_A })])
  await until(() => r.directory.get('s@srv') !== undefined)
  expect(await r.hook('srv', 's', 'Stop')).toEqual({})
  await r.mirror('srv', 's', [{ kind: 'text', text: 'ghost' }])
  await r.flow.settled()
  expect(log.filter((l) => l !== 'stale s@srv')).toEqual([])
  expect(log).toContain('stale s@srv')
  expect((await r.blocks('s@srv')).length).toBe(0)
})

eachStore('permission events on the wire reach the extension for live sessions only', async (env) => {
  const r = await started(env)
  const seen: string[] = []
  r.flow.extend({
    onPermission: (s, req) => {
      seen.push(`${s.key} ${req.request_id}`)
      return Promise.resolve()
    },
  })
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'permission', tag: 't1', request } })
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'permission', tag: 'zz', request: { ...request, request_id: 'r2' } } })
  await until(() => seen.length === 1)
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(seen).toEqual(['t1@mac r1'])
})

eachStore('an ended bridge event tells the extension the session ended', async (env) => {
  const r = await started(env)
  const log: string[] = []
  r.flow.extend(extension(log))
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t1', { sessionId: SID_A, connected: false, status: 'ended' }) } })
  await until(() => log.includes('ended t1@mac'))
  expect(log).toEqual(['ended t1@mac'])
})
