import { expect } from 'bun:test'
import { newUlid } from '../../src/index'
import { until } from '../support/helpers'
import { SID_A, SID_B, SID_C } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { CLAUDE_PROVIDER } from '../support/ws'
import { defaults, inputRig } from './support'

const blocksOf = async (r: Awaited<ReturnType<typeof inputRig>>, key: string) => (await r.all(key)).map((m) => m.blocks)

eachStore('an idle session gets the text as an inbound command and turns busy, nothing is held', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  expect(await r.send('t1@mac', 'hello')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'hello' } }])
  expect(r.session('t1@mac').status).toBe('busy')
  const messages = await r.all('t1@mac')
  expect(messages.map((m) => [m.author.kind, m.blocks])).toEqual([['user', [{ type: 'markdown', text: 'hello' }]]])
})

eachStore('a busy session holds the text instead of delivering it', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  expect(await r.send('t1@mac', 'one more')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([])
  const held = (await r.all('t1@mac')).at(-1)
  const block = held?.blocks[0]
  if (block?.type !== 'held') throw new Error('not a held block')
  expect(block.entries.map((e) => e.text)).toEqual(['one more'])
  expect([block.stalled, block.similar]).toEqual([false, []])
  expect(held?.author).toEqual({ kind: 'system' })
  expect(held?.notify).toBe(false)
})

eachStore('a session awaiting a permission or an answer refuses the text', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'awaiting_permission' }), snap('t2', { sessionId: SID_B, status: 'awaiting_answer' })])
  expect(await r.send('t1@mac', 'yes')).toEqual({ ok: false, code: 'awaiting_answer' })
  expect(await r.send('t2@mac', 'typed')).toEqual({ ok: false, code: 'awaiting_answer' })
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('typed text goes to an extension while a question is open, which can answer it', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'awaiting_answer' }), snap('t2', { sessionId: SID_B, status: 'awaiting_permission' })])
  const seen: string[] = []
  r.input.user.extend({
    text: (s, text) => {
      seen.push(`${s.key}:${text}`)
      return Promise.resolve(text === 'A' ? { ok: true } : undefined)
    },
  })
  expect(await r.send('t1@mac', 'A')).toMatchObject({ ok: true })
  expect(await r.send('t1@mac', 'B')).toEqual({ ok: false, code: 'awaiting_answer' })
  expect(await r.send('t2@mac', 'A')).toEqual({ ok: false, code: 'awaiting_answer' })
  expect(seen).toEqual(['t1@mac:A', 't1@mac:B'])
})

eachStore('a closed session offers resume and the resume action reopens it on its machine', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, name: 'plan 2' })])
  r.session('t1@mac').connected = false
  r.session('t1@mac').status = 'ended'
  expect(await r.send('t1@mac', 'hello?')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([])
  const offer = (await r.all('t1@mac')).at(-1)
  expect(offer?.blocks).toEqual([{ type: 'notice', code: 'session_ended' }])
  const button = offer?.actions.flat()[0]
  expect(button?.label).toEqual({ code: 'button_resume' })
  expect(button?.action.type).toBe('session.resume')
  if (button === undefined) throw new Error('no resume button')
  const handler = r.input.actions['session.resume']
  expect(await handler?.({ type: 'session.resume', conversationId: r.conversation('t1@mac') })).toEqual({ ok: true })
  expect(r.commands('mac', 'resume')).toEqual([{ name: 'resume', args: { cwd: '/w/demo', provider: 'claude', sessionId: SID_A, name: 'plan 2' } }])
})

eachStore('resume refuses an offline machine and a live session is left alone', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const id = r.conversation('t1@mac')
  const resume = r.input.actions['session.resume']
  expect(await resume?.({ type: 'session.resume', conversationId: id })).toEqual({ ok: true })
  expect(r.commands('mac', 'resume')).toEqual([])
  r.session('t1@mac').connected = false
  r.session('t1@mac').status = 'ended'
  r.agents.mac?.side.close()
  await until(() => !r.links.isOnline('mac'))
  expect(await resume?.({ type: 'session.resume', conversationId: id })).toEqual({ ok: false, code: 'offline' })
})

eachStore('an unknown conversation is stale and a control conversation without an extension is not supported', async (env) => {
  const r = await inputRig(env)
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: '01JZZZZZZZZZZZZZZZZZZZZZZZ', text: 'x' }, 'web')).toEqual({
    ok: false,
    code: 'action_stale',
  })
  const control = await r.records.openConversation({ kind: 'control', title: 'Control' })
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: control.id, text: 'x' }, 'web')).toEqual({ ok: false, code: 'not_supported' })
  r.input.user.extend({ other: (c, text) => Promise.resolve(c.kind === 'control' && text === 'code' ? { ok: true } : undefined) })
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: control.id, text: 'code' }, 'web')).toMatchObject({ ok: true })
})

eachStore('two machines with the same tag never cross their input', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await r.start('srv', [snap('t1', { sessionId: SID_B })])
  expect(r.conversation('t1@mac')).not.toBe(r.conversation('t1@srv'))
  await r.send('t1@srv', 'to server')
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(r.commands('srv', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'to server' } }])
  expect(await blocksOf(r, 't1@mac')).toEqual([])
})

eachStore('a failed inbound command answers with the code and leaves the session idle', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })], {
    inbound: () => {
      throw new Error('boom')
    },
  })
  expect(await r.send('t1@mac', 'hello')).toEqual({ ok: false, code: 'internal' })
  expect(r.session('t1@mac').status).toBe('idle')
})

eachStore('a message to an idle session on an offline machine is held, not refused', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  r.agents.mac?.side.close()
  await until(() => !r.links.isOnline('mac'))
  r.session('t1@mac').connected = true
  r.session('t1@mac').status = 'idle'
  expect(await r.send('t1@mac', 'hello')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('background subagent hooks keep the session idle so a message from the phone is delivered, not held', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const idle = snap('t1', { sessionId: SID_A, status: 'idle' })
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Agent' }, snap('t1', { sessionId: SID_A, status: 'busy' }))
  await r.hook('mac', 't1', 'SubagentStart', { agent_id: 'a1', agent_type: 'general-purpose' }, snap('t1', { sessionId: SID_A, status: 'busy' }))
  await r.hook('mac', 't1', 'Stop', {}, idle)
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Bash', agent_id: 'a1', agent_type: 'general-purpose' }, idle)
  await r.flow.settled()
  expect(await r.send('t1@mac', 'from phone')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'from phone' } }])
  expect((await r.all('t1@mac')).some((m) => m.blocks.some((b) => b.type === 'held'))).toBe(false)
})

eachStore('editing a user message rewrites it, only the user own messages, and readMark only moves forward', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await r.send('t1@mac', 'first')
  const [mine] = await r.all('t1@mac')
  if (mine === undefined) throw new Error('no message')
  expect(await r.input.intents.userEdit({ type: 'userEdit', messageId: mine.id, text: 'first fixed' })).toEqual({ ok: true })
  const after = await r.store.messages.get(mine.id)
  expect(after?.blocks).toEqual([{ type: 'markdown', text: 'first fixed' }])
  expect(after?.editedAt).toBe(env.clock.now())
  const system = await r.records.createMessage({ conversationId: mine.conversationId, author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'done' }] })
  expect(await r.input.intents.userEdit({ type: 'userEdit', messageId: system.id, text: 'x' })).toEqual({ ok: false, code: 'action_stale' })
  await r.input.intents.readMark({ type: 'readMark', conversationId: mine.conversationId, messageId: system.id })
  await r.input.intents.readMark({ type: 'readMark', conversationId: mine.conversationId, messageId: mine.id })
  expect(await r.store.settings.readUpTo(mine.conversationId)).toBe(system.id)
  const reads = (await r.store.events.after(0, 1000)).flatMap((e) => (e.type === 'conversation.read' ? [e] : []))
  expect(reads.map((e) => ('messageId' in e ? [e.conversationId, e.messageId] : []))).toEqual([[mine.conversationId, system.id]])
  expect(await r.input.intents.readMark({ type: 'readMark', conversationId: mine.conversationId, messageId: '01JZZZZZZZZZZZZZZZZZZZZZZZ' })).toEqual({
    ok: false,
    code: 'action_stale',
  })
})

eachStore('a user message carries the origin of the adapter that sent it', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await r.send('t1@mac', 'hello', 'telegram')
  const message = (await r.all('t1@mac')).find((m) => m.author.kind === 'user')
  expect(message?.origin).toBe('telegram')
})

eachStore('userMessage returns the id of the stored message', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const result = await r.send('t1@mac', 'hello')
  if (!result.ok || result.messageId === undefined) throw new Error('no message id')
  const stored = await r.store.messages.get(result.messageId)
  expect(stored?.blocks).toEqual([{ type: 'markdown', text: 'hello' }])
  expect(stored?.author).toEqual({ kind: 'user' })
})

eachStore('a held message returns its id too', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  const result = await r.send('t1@mac', 'later')
  if (!result.ok || result.messageId === undefined) throw new Error('no message id')
  expect((await r.store.messages.get(result.messageId))?.blocks).toEqual([{ type: 'markdown', text: 'later' }])
})

eachStore('a message to a closed session still returns the id of what was stored', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const conversationId = r.conversation('t1@mac')
  r.directory.markGone('mac')
  const result = await r.input.intents.userMessage({ type: 'userMessage', conversationId, text: 'anyone?' }, 'web')
  if (!result.ok || result.messageId === undefined) throw new Error('no message id')
  expect((await r.store.messages.get(result.messageId))?.origin).toBe('web')
})

eachStore('refusals carry no message id', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'awaiting_permission' })])
  expect(await r.send('t1@mac', 'yes')).toEqual({ ok: false, code: 'awaiting_answer' })
  const missing = await r.input.intents.userMessage({ type: 'userMessage', conversationId: 'nope', text: 'x' }, 'web')
  expect(missing).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('the held header names the provider the machine declared', async (env) => {
  const r = await inputRig(env)
  const gemini = { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, terminal: false } }
  const sessions = [snap('g1', { sessionId: SID_A, provider: 'gemini', status: 'busy' })]
  r.connect('mac', sessions, { providers: [CLAUDE_PROVIDER, gemini] }, defaults)
  await until(() => r.directory.get('g1@mac')?.conversationId !== undefined)
  await r.send('g1@mac', 'more')
  const blocks = (await r.all('g1@mac')).flatMap((m) => m.blocks)
  expect(blocks.find((b) => b.type === 'held')).toMatchObject({ provider: 'Gemini' })
})

eachStore('a message to an idle session is stored first and turns delivered once the inbound command is acknowledged', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const seen: (string | undefined)[] = []
  r.bus.subscribe(0, (event) => {
    if (event.type === 'message.created' || event.type === 'message.updated') seen.push(`${event.type}:${event.message.delivery ?? 'none'}`)
  })
  await r.send('t1@mac', 'hello')
  await until(() => seen.length === 2)
  expect(seen).toEqual(['message.created:stored', 'message.updated:delivered'])
  const user = (await r.all('t1@mac')).find((m) => m.author.kind === 'user')
  expect(user?.delivery).toBe('delivered')
})

eachStore('a refused inbound command leaves the message stored', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  r.session('t1@mac').connected = false
  r.session('t1@mac').status = 'ended'
  await r.send('t1@mac', 'hello')
  const user = (await r.all('t1@mac')).find((m) => m.author.kind === 'user')
  expect(user?.delivery).toBe('stored')
})

eachStore('a message to a conversation that is not a session carries no delivery state', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const control = await r.records.openConversation({ kind: 'control', title: 'c' })
  await r.input.intents.userMessage({ type: 'userMessage', conversationId: control.id, text: 'x' }, 'web')
  const user = (await r.store.messages.page(control.id)).find((m) => m.author.kind === 'user')
  expect(user !== undefined && 'delivery' in user).toBe(false)
})

eachStore('command hook handles a session message without forwarding it', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const seen: string[] = []
  r.input.user.extend({
    command: (c, text, _id, origin) => {
      seen.push(`${c.kind}:${text}:${origin}`)
      return Promise.resolve(text === '/x' ? { ok: true } : undefined)
    },
  })
  expect(await r.send('t1@mac', '/x')).toMatchObject({ ok: true, messageId: expect.stringMatching(/./) as unknown })
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(r.session('t1@mac').status).toBe('idle')
  expect(await r.send('t1@mac', 'plain')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'plain' } }])
  expect(seen).toEqual(['session:/x:web', 'session:plain:web'])
})

eachStore('command hook runs when the session is not live', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const conversationId = r.conversation('t1@mac')
  r.session('t1@mac').connected = false
  r.session('t1@mac').status = 'ended'
  const seen: string[] = []
  r.input.user.extend({
    command: (_c, text) => {
      seen.push(text)
      return Promise.resolve({ ok: true })
    },
  })
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId, text: '/x' }, 'web')).toMatchObject({ ok: true })
  expect(seen).toEqual(['/x'])
})

eachStore('control result carries consumed true', async (env) => {
  const r = await inputRig(env)
  const control = await r.records.openConversation({ kind: 'control', title: 'Control' })
  r.input.user.extend({ command: (_c, text) => Promise.resolve(text === '/x' ? { ok: true } : undefined) })
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: control.id, text: '/x' }, 'web')).toMatchObject({ ok: true, consumed: true })
  expect(await r.input.intents.userMessage({ type: 'userMessage', conversationId: control.id, text: 'y' }, 'web')).toEqual({ ok: false, code: 'not_supported' })
})

const readEvents = async (r: Awaited<ReturnType<typeof inputRig>>) => (await r.store.events.after(0, 1000)).filter((e) => e.type === 'conversation.read')

async function threeNotices(r: Awaited<ReturnType<typeof inputRig>>) {
  await r.start('mac', [snap('t1', { sessionId: SID_A }), snap('t2', { sessionId: SID_B }), snap('t3', { sessionId: SID_C })])
  const results = await Promise.all([r.send('t1@mac', 'x'), r.send('t2@mac', 'x'), r.send('t3@mac', 'x')])
  expect(results.every((result) => result.ok)).toBe(true)
  const notice = async (key: string) =>
    r.records.createMessage({
      conversationId: (await r.all(key))[0]?.conversationId ?? '',
      author: { kind: 'system' },
      blocks: [{ type: 'notice', code: 'done' }],
    })
  return [await notice('t1@mac'), await notice('t2@mac'), await notice('t3@mac')] as const
}

const markOf = (message: { conversationId: string; id: string }) => ({ conversationId: message.conversationId, messageId: message.id })

eachStore('readMarkMany publishes one conversation.read per moved conversation, none for the unmoved, nothing the second time', async (env) => {
  const r = await inputRig(env)
  const [first, second, third] = await threeNotices(r)
  const marks = [markOf(first), markOf(second)]
  expect(await r.input.intents.readMarkMany({ type: 'readMarkMany', marks })).toEqual({ ok: true })
  expect(await r.store.settings.readUpTo(first.conversationId)).toBe(first.id)
  expect(await r.store.settings.readUpTo(second.conversationId)).toBe(second.id)
  expect(await r.store.settings.readUpTo(third.conversationId)).toBeUndefined()
  expect((await readEvents(r)).map((e) => e.conversationId)).toEqual([first.conversationId, second.conversationId])
  expect(await r.input.intents.readMarkMany({ type: 'readMarkMany', marks })).toEqual({ ok: true })
  expect(await readEvents(r)).toHaveLength(2)
})

eachStore('readMarkMany moves an existing row forward with a newer id and leaves it with an older id', async (env) => {
  const r = await inputRig(env)
  const [first, second] = await threeNotices(r)
  const later = await r.records.createMessage({ conversationId: first.conversationId, author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'done' }] })
  expect(first.id < later.id).toBe(true)
  await r.input.intents.readMarkMany({ type: 'readMarkMany', marks: [markOf(first), markOf(second)] })
  await r.input.intents.readMarkMany({ type: 'readMarkMany', marks: [markOf(later)] })
  expect(await r.store.settings.readUpTo(first.conversationId)).toBe(later.id)
  expect(await readEvents(r)).toHaveLength(3)
  await r.input.intents.readMarkMany({ type: 'readMarkMany', marks: [markOf(first)] })
  expect(await r.store.settings.readUpTo(first.conversationId)).toBe(later.id)
  expect(await readEvents(r)).toHaveLength(3)
})

eachStore('readMarkMany skips a mark whose message no longer exists or belongs to another conversation and applies the rest', async (env) => {
  const r = await inputRig(env)
  const [first, second, third] = await threeNotices(r)
  const swept = newUlid(Date.now() + 1000)
  const result = await r.input.intents.readMarkMany({
    type: 'readMarkMany',
    marks: [markOf(first), { conversationId: second.conversationId, messageId: swept }, { conversationId: third.conversationId, messageId: first.id }],
  })
  expect(result).toEqual({ ok: true })
  expect(await r.store.settings.readUpTo(first.conversationId)).toBe(first.id)
  expect(await r.store.settings.readUpTo(second.conversationId)).toBeUndefined()
  expect(await r.store.settings.readUpTo(third.conversationId)).toBeUndefined()
  expect(await readEvents(r)).toHaveLength(1)
})

eachStore('a single read mark racing a batch mark never moves the read position backwards', async (env) => {
  const r = await inputRig(env)
  const [first] = await threeNotices(r)
  const later = await r.records.createMessage({ conversationId: first.conversationId, author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'done' }] })
  await Promise.all([r.store.settings.setReadUpTo(first.conversationId, first.id), r.store.settings.setReadUpToMany([markOf(later)])])
  expect(await r.store.settings.readUpTo(first.conversationId)).toBe(later.id)
  expect(await r.store.settings.setReadUpTo(first.conversationId, first.id)).toBe(false)
  expect(await r.store.settings.readUpTo(first.conversationId)).toBe(later.id)
})
