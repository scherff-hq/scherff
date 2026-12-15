import { expect, setDefaultTimeout } from 'bun:test'
import { waitFor } from '../../packages/adapter-telegram/test/support/fake-bot'
import { chunkUpdate, pidAlive, thoughtUpdate, waitUntil } from '../../packages/agent/test/support/acp'
import { assistantLine, appendTranscript } from './support'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { everyText, buttonsOf, ownerText, press, sentWith, startFromWizard, textOf, threadOf, withGemini } from './acp-support'
import type { Gem } from './acp-support'

setDefaultTimeout(30_000)

const CLAUDE_CWD = '/x/claude'

const toolStep = (id: string, status: string, extra: object) => ({
  notify: {
    method: 'session/update',
    params: {
      sessionId: 'fake-session-1',
      update: { sessionUpdate: status === 'pending' ? 'tool_call' : 'tool_call_update', toolCallId: id, status, ...extra },
    },
  },
})

const END = { stopReason: 'end_turn' }

const ask = {
  request: {
    method: 'session/request_permission',
    params: {
      sessionId: 'fake-session-1',
      toolCall: { toolCallId: 't1', title: 'Run ls', kind: 'execute', status: 'pending' },
      options: [
        { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
        { optionId: 'proceed_always', name: 'Allow for this session', kind: 'allow_always' },
        { optionId: 'cancel', name: 'Reject', kind: 'reject_once' },
      ],
    },
  },
}

const TURN_ONE = {
  before: [
    thoughtUpdate('first private thoughts'),
    chunkUpdate('Looking at the folder'),
    ask,
    toolStep('t1', 'pending', { title: 'Run ls', kind: 'execute' }),
    toolStep('t1', 'completed', { content: [{ type: 'content', content: { type: 'text', text: 'a.txt' } }] }),
    chunkUpdate('Listing finished'),
  ],
  result: END,
}

const TURN_TWO = { before: [thoughtUpdate('weighing the options'), chunkUpdate('second reply')], result: END }

const promptsOf = (gem: Gem) => JSON.stringify(gem.fake.requests('session/prompt'))

async function done(gem: Gem, thread: number, count: number): Promise<void> {
  await waitFor(
    () => gem.bot.of('sendMessage').filter((c) => threadOf(c) === thread && textOf(c).includes('✅ Done')).length >= count,
    `done card ${String(count)}`,
    8000,
  )
}

async function firstTurn(gem: Gem, thread: number, conversationId: string): Promise<void> {
  const { bot } = gem
  ownerText(bot, thread, 'list the folder')
  await waitFor(() => sentWith(bot, 'Run ls') !== undefined, 'the permission card', 8000)
  const card = sentWith(bot, 'Run ls') ?? thrown('no card')
  expect(buttonsOf(card).map((b) => b.text)).toEqual(['Allow', 'Reject', '✅ Always accept'])
  expect(threadOf(card)).toBe(thread)
  await press(bot, thread, 'Allow')
  await done(gem, thread, 1)
  const doneCard = bot.of('sendMessage').find((c) => threadOf(c) === thread && textOf(c).includes('✅ Done'))
  expect((doneCard === undefined ? [{ text: 'missing' }] : buttonsOf(doneCard)).map((b) => b.text)).toEqual(['📱 Switch to away mode'])
  expect(sentWith(bot, 'Looking at the folder')).toBeDefined()
  expect(sentWith(bot, 'Listing finished')).toBeDefined()
  const answers = gem.fake.log().filter((e) => e.kind === 'response')
  expect(answers).toHaveLength(1)
  expect(answers[0]?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'proceed_once' } })
  expect(promptsOf(gem)).toContain('list the folder')
  const first = await gem.messagesOf(conversationId)
  expect(first.flatMap((m) => m.blocks).find((b) => b.type === 'permission')).toMatchObject({ state: 'allowed', chosen: 'Allow' })
  expect(JSON.stringify(first)).not.toContain('first private thoughts')
  expect(everyText(bot).join('\n')).not.toContain('ended the turn early')
  expect(everyText(bot).join('\n')).not.toContain('first private thoughts')
}

async function secondTurnAtFull(gem: Gem, thread: number, conversationId: string): Promise<void> {
  const { bot } = gem
  await gem.w.act({ type: 'settings.mirror', level: 'full' })
  ownerText(bot, thread, 'and again')
  await done(gem, thread, 2)
  const quote = bot.of('sendMessage').find((c) => textOf(c).includes('weighing the options')) ?? thrown('no quote')
  expect(String(quote.params.parse_mode)).toBe('HTML')
  expect(textOf(quote)).toContain('<blockquote>weighing the options</blockquote>')
  const blocks = (await gem.messagesOf(conversationId)).flatMap((m) => m.blocks)
  expect(blocks.filter((b) => b.type === 'quote')).toEqual([{ type: 'quote', text: 'weighing the options' }])
  const order = blocks.flatMap((b) => (b.type === 'quote' ? ['quote'] : b.type === 'markdown' && b.text === 'second reply' ? ['reply'] : []))
  expect(order).toEqual(['quote', 'reply'])
}

async function claudeBeside(gem: Gem): Promise<void> {
  const { bot, w } = gem
  const claude = await w.openSession(gem.rig, 'c1', CLAUDE_CWD, { name: 'claude one' })
  appendTranscript(claude.path, [assistantLine('hello from claude', CLAUDE_CWD)])
  await gem.rig.hook({ ...claude.base, hook_event_name: 'Stop' })
  await waitFor(() => sentWith(bot, 'hello from claude') !== undefined, 'the Claude topic', 6000)
  const claudeThread = threadOf(sentWith(bot, 'hello from claude') ?? thrown('no Claude reply'))
  expect(claude.conversation.provider).toBe('claude')
  ownerText(bot, claudeThread, 'run the claude tests')
  await until(() => claude.bridge.got.length === 1)
  expect(claude.bridge.got[0]).toEqual({ type: 'inbound', text: 'run the claude tests' })
  claude.bridge.ws.send(
    JSON.stringify({ type: 'permission_request', request_id: 'perm1', tool_name: 'Bash', description: 'bun test', input_preview: 'bun test' }),
  )
  await waitFor(() => sentWith(bot, 'bun test') !== undefined, 'the Claude permission card', 4000)
  const claudeCard = sentWith(bot, 'bun test') ?? thrown('no Claude card')
  expect(buttonsOf(claudeCard).map((b) => b.text)).toEqual(['✅ Allow', '❌ Deny'])
  await press(bot, claudeThread, '✅ Allow')
  await until(() => claude.bridge.got.some((m) => m.type === 'verdict'))
  expect(claude.bridge.got.find((m) => m.type === 'verdict')).toEqual({ type: 'verdict', request_id: 'perm1', behavior: 'allow' })
  expect(gem.fake.requests('session/prompt')).toHaveLength(2)
  expect(bot.of('createForumTopic').filter((c) => String(c.params.name).startsWith('Gemini'))).toHaveLength(1)
}

eachStore(
  'a Gemini session from the Telegram wizard streams, asks with the once options only, shows thoughts by mirror level and sits next to a Claude session',
  async (env) => {
    await withGemini(env, { methods: { 'session/prompt': [TURN_ONE, TURN_TWO] } }, {}, async (gem) => {
      const thread = await startFromWizard(gem, 'probe')
      expect(String(gem.bot.of('createForumTopic')[1]?.params.name)).toContain('Gemini · probe')
      expect(gem.fake.requests('session/new')).toHaveLength(1)
      const conversation = await gem.conversationOf('fake-session-1')
      expect((await gem.boot()).conversations.find((c) => c.id === conversation.id)).toMatchObject({ provider: 'gemini' })
      await firstTurn(gem, thread, conversation.id)
      await secondTurnAtFull(gem, thread, conversation.id)
      await claudeBeside(gem)
    })
  },
)

function thrown(message: string): never {
  throw new Error(message)
}

eachStore('closing a Gemini session mid turn cancels the turn, ends the child and leaves no live session and no crash notice', async (env) => {
  await withGemini(env, { methods: { 'session/prompt': { before: [chunkUpdate('working on it')], hang: true } } }, {}, async (gem) => {
    const { bot, w } = gem
    const thread = await startFromWizard(gem, 'probe')
    const conversation = await gem.conversationOf('fake-session-1')
    ownerText(bot, thread, 'go')
    await waitFor(() => sentWith(bot, 'working on it') !== undefined, 'the partial reply', 8000)
    await until(async () => (await w.adapter.ctx?.dashboard())?.sessions.some((s) => s.conversationId === conversation.id && s.status === 'busy') === true)
    await w.act({ type: 'session.close', conversationId: conversation.id, confirm: false })
    await press(bot, thread, 'Yes, close')
    await waitUntil(() => gem.fake.notifications('session/cancel').length === 1)
    await waitUntil(() => gem.spawns.pids().length > 0 && gem.spawns.pids().every((pid) => !pidAlive(pid)))
    await until(async () => (await w.adapter.ctx?.dashboard())?.sessions.some((s) => s.conversationId === conversation.id) === false)
    await waitFor(() => sentWith(bot, 'The session was closed') !== undefined, 'the closed notice', 4000)
    expect(everyText(bot).join('\n')).not.toContain('stopped on')
  })
})

eachStore('after an agent restart the Gemini session is loaded again, its replay is not shown twice and it answers new messages', async (env) => {
  const script = {
    methods: {
      'session/prompt': { before: [chunkUpdate('fresh answer')], result: END },
      'session/load': { before: [chunkUpdate('REPLAY-QUESTION', 'user_message_chunk'), chunkUpdate('REPLAY-ANSWER')] },
    },
  }
  await withGemini(env, script, {}, async (gem) => {
    const { bot } = gem
    const thread = await startFromWizard(gem, 'probe')
    const conversation = await gem.conversationOf('fake-session-1')
    ownerText(bot, thread, 'one')
    await done(gem, thread, 1)
    const before = await gem.messagesOf(conversation.id)
    const answers = (messages: typeof before) => messages.flatMap((m) => m.blocks).filter((b) => b.type === 'markdown' && b.text === 'fresh answer')
    expect(answers(before)).toHaveLength(1)
    const rig = await gem.restartAgent()
    await waitUntil(() => gem.fake.requests('session/load').length === 1)
    await until(async () => (await gem.w.adapter.ctx?.dashboard())?.machines.some((m) => m.online) === true)
    await until(async () => (await gem.w.adapter.ctx?.dashboard())?.sessions.some((s) => s.conversationId === conversation.id && s.status === 'idle') === true)
    expect(gem.fake.requests('session/new')).toHaveLength(1)
    expect(gem.fake.requests('session/load')[0]?.params).toMatchObject({ sessionId: 'fake-session-1', cwd: gem.cwd })
    expect((await gem.boot()).conversations.filter((c) => c.kind === 'session')).toHaveLength(1)
    expect((await gem.boot()).conversations.find((c) => c.id === conversation.id)?.status).toBe('open')
    ownerText(bot, thread, 'two')
    await done(gem, thread, 2)
    const after = await gem.messagesOf(conversation.id)
    expect(answers(after)).toHaveLength(2)
    expect(JSON.stringify(after)).not.toContain('REPLAY-')
    expect(everyText(bot).join('\n')).not.toContain('ended the turn early')
    expect(everyText(bot).join('\n')).not.toContain('REPLAY-')
    expect(gem.fake.requests('session/prompt')).toHaveLength(2)
    expect(rig.config.machineId).toBe(gem.rig.config.machineId)
  })
})
