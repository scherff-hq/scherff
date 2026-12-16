import { afterEach, expect, test } from 'bun:test'
import { cleanRigs, conversation, rejection } from '@scherff/sdk/testing'
import type { DashboardState } from '@scherff/sdk'
import { createBotApi } from '../../src/bot/api'
import { createTopics } from '../../src/topics/topics'
import { FAKE_TOKEN } from '../support/fake-bot'
import { CHAT, topicRig } from '../support/topic-rig'
import type { TopicRig } from '../support/topic-rig'

const rigs: TopicRig[] = []

afterEach(async () => {
  for (const rig of rigs.splice(0)) await rig.bot.stop()
  cleanRigs()
})

function rigged(): TopicRig {
  const rig = topicRig()
  rigs.push(rig)
  return rig
}

const GONE = { status: 400, description: 'Bad Request: message thread not found' }

function machine(id: string, name: string, extra: Partial<DashboardState['machines'][number]> = {}): DashboardState['machines'][number] {
  return { id, name, online: true, favorites: [], accounts: {}, providers: [], ...extra }
}

test('two concurrent first messages create one topic and store its thread', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Fix login', cwd: '/work/app', machineId: 'm1' })
  rig.core.conversations.push(c)
  const [a, b] = await Promise.all([rig.topics.ensure(c.id), rig.topics.ensure(c.id)])
  expect(a).toBe(b)
  expect(rig.bot.of('createForumTopic')).toHaveLength(1)
  expect(rig.bot.of('createForumTopic')[0]?.params).toMatchObject({ chat_id: CHAT })
  expect(await rig.core.ctx.refs.external('conversation', c.id)).toBe(String(a))
  expect(await rig.topics.ensure(c.id)).toBe(a)
  expect(rig.bot.of('createForumTopic')).toHaveLength(1)
})

test('a restart keeps the thread through the refs and creates nothing', async () => {
  const rig = rigged()
  const c = conversation(1)
  rig.core.conversations.push(c)
  await rig.core.ctx.refs.put('conversation', c.id, '777')
  expect(await rig.topics.ensure(c.id)).toBe(777)
  expect(rig.bot.of('createForumTopic')).toHaveLength(0)
})

test('the title is the lead, the folder label and the machine only with two machines', async () => {
  const rig = rigged()
  rig.core.dashboard = { ...rig.core.dashboard, machines: [machine('m1', 'Laptop', { favorites: [{ label: 'My App', path: '/work/app' }] })] }
  const c = conversation(1, { title: 'Fix login', cwd: '/work/app', machineId: 'm1' })
  const plain = conversation(2, { title: 'Other', cwd: '/work/zeta', machineId: 'm1' })
  rig.core.conversations.push(c, plain)
  await rig.topics.ensure(c.id)
  await rig.topics.ensure(plain.id)
  expect(rig.bot.of('createForumTopic').map((call) => call.params.name)).toEqual(['💤 Fix login · My App', '💤 Other · zeta'])
  rig.core.dashboard = { ...rig.core.dashboard, machines: [machine('m1', 'Laptop'), machine('m2', 'Server')] }
  const third = conversation(3, { title: 'Third', cwd: '/work/zeta', machineId: 'm2' })
  rig.core.conversations.push(third)
  await rig.topics.ensure(third.id)
  expect(rig.bot.of('createForumTopic')[2]?.params.name).toBe('💤 Third · zeta · Server')
})

test('the title is clipped to 124 characters with an ellipsis', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'x'.repeat(300), cwd: '/work/app' })
  rig.core.conversations.push(c)
  await rig.topics.ensure(c.id)
  const name = String(rig.bot.of('createForumTopic')[0]?.params.name)
  expect(Array.from(name)).toHaveLength(124)
  expect(name.endsWith('…')).toBe(true)
})

test('a live dashboard session drops the sleep mark and retitle sets it back', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Fix', cwd: '/work/app', machineId: 'm1' })
  rig.core.conversations.push(c)
  const live: DashboardState = {
    ...rig.core.dashboard,
    machines: [machine('m1', 'Laptop')],
    sessions: [
      {
        conversationId: c.id,
        title: 'Fix',
        status: 'idle',
        machineId: 'm1',
        machineName: 'Laptop',
        provider: 'claude',
        capabilities: {
          accounts: false,
          usage: false,
          context: false,
          handoff: false,
          rollover: false,
          compact: false,
          terminal: false,
          resume: false,
          pastSessions: false,
          subagents: false,
          login: false,
        },
        actions: [],
      },
    ],
  }
  rig.core.dashboard = live
  const thread = await rig.topics.ensure(c.id)
  expect(rig.bot.of('createForumTopic')[0]?.params.name).toBe('Fix · app')
  await rig.topics.retitle(c, { ...live, sessions: [] })
  expect(rig.bot.of('editForumTopic')).toHaveLength(1)
  expect(rig.bot.of('editForumTopic')[0]?.params).toMatchObject({ chat_id: CHAT, message_thread_id: thread, name: '💤 Fix · app' })
  await rig.topics.retitle(c, { ...live, sessions: [] })
  expect(rig.bot.of('editForumTopic')).toHaveLength(1)
  await rig.topics.retitle(c, live)
  expect(rig.bot.of('editForumTopic')[1]?.params.name).toBe('Fix · app')
})

test('retitle sends nothing for a conversation that has no topic yet', async () => {
  const rig = rigged()
  const c = conversation(1)
  await rig.topics.retitle(c, rig.core.dashboard)
  expect(rig.bot.calls).toHaveLength(0)
})

test('a new topic gets a silent account line when the provider has several accounts', async () => {
  const rig = rigged()
  const account = { isDefault: false, removable: true }
  const c = conversation(1, { title: 'Fix', cwd: '/work/app', machineId: 'm1', provider: 'claude' })
  rig.core.conversations.push(c)
  rig.core.dashboard = {
    ...rig.core.dashboard,
    machines: [
      machine('m1', 'Laptop', {
        accounts: {
          claude: [
            { id: 'a1', label: 'Work <1>', ...account, isDefault: true },
            { id: 'a2', label: 'Home', ...account },
          ],
        },
      }),
    ],
    sessions: [
      {
        conversationId: c.id,
        title: 'Fix',
        status: 'idle',
        machineId: 'm1',
        machineName: 'Laptop',
        provider: 'claude',
        capabilities: {
          accounts: true,
          usage: false,
          context: false,
          handoff: false,
          rollover: false,
          compact: false,
          terminal: false,
          resume: false,
          pastSessions: false,
          subagents: false,
          login: false,
        },
        account: 'a1',
        actions: [],
      },
    ],
  }
  const thread = await rig.topics.ensure(c.id)
  const sent = rig.bot.of('sendMessage')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.params).toMatchObject({ message_thread_id: thread, text: '👤 Work &lt;1&gt;', disable_notification: true })
})

test('no account line with a single account', async () => {
  const rig = rigged()
  const c = conversation(1, { cwd: '/work/app', machineId: 'm1', provider: 'claude' })
  rig.core.conversations.push(c)
  rig.core.dashboard = {
    ...rig.core.dashboard,
    machines: [machine('m1', 'Laptop', { accounts: { claude: [{ id: 'a1', label: 'Work', isDefault: true, removable: false }] } })],
  }
  await rig.topics.ensure(c.id)
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
})

test('the control conversation gets the control title', async () => {
  const rig = rigged()
  const c = conversation(1, { kind: 'control', title: 'Control' })
  rig.core.conversations.push(c)
  await rig.topics.ensure(c.id)
  expect(rig.bot.of('createForumTopic')[0]?.params.name).toBe('🎛 Control')
})

test('a deleted topic of a live conversation is recreated once and the second failure inside 30 s is logged', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Fix' })
  rig.core.conversations.push(c)
  const first = await rig.topics.ensure(c.id)
  const second = await rig.topics.onGone(c.id)
  expect(second).toBeDefined()
  expect(second).not.toBe(first)
  expect(await rig.core.ctx.refs.external('conversation', c.id)).toBe(String(second))
  expect(rig.bot.of('createForumTopic')).toHaveLength(2)
  rig.clock.now += 10_000
  expect(await rig.topics.onGone(c.id)).toBeUndefined()
  expect(rig.bot.of('createForumTopic')).toHaveLength(2)
  expect(rig.core.rigged.logged.some((entry) => entry.level === 'error' && entry.message.includes('deleted again'))).toBe(true)
  expect(await rig.core.ctx.refs.external('conversation', c.id)).toBe(String(second))
  rig.clock.now += 25_000
  const third = await rig.topics.onGone(c.id)
  expect(third).toBeDefined()
  expect(rig.bot.of('createForumTopic')).toHaveLength(3)
})

test('a deleted topic of an ended conversation is never recreated, also after a restart', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Done', status: 'closed' })
  rig.core.conversations.push(c)
  await rig.topics.ensure(c.id)
  expect(await rig.topics.onGone(c.id)).toBeUndefined()
  expect(await rig.core.ctx.refs.external('conversation', c.id)).toBeUndefined()
  expect(rig.core.rigged.store.get(`deleted:${c.id}`)).toBe(true)
  expect((await rejection(rig.topics.ensure(c.id))).message).toContain('was deleted')
  const restarted = createTopics({
    api: createBotApi({ token: FAKE_TOKEN, apiBase: rig.bot.url }),
    ctx: rig.core.ctx,
    chatId: CHAT,
    locale: 'en',
    now: () => 1,
  })
  expect((await rejection(restarted.ensure(c.id))).message).toContain('was deleted')
  expect(rig.bot.of('createForumTopic')).toHaveLength(1)
})

test('retitle that finds the topic gone recreates a live conversation once', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Fix' })
  rig.core.conversations.push(c)
  await rig.topics.ensure(c.id)
  rig.bot.script('editForumTopic', GONE)
  await rig.topics.retitle({ ...c, title: 'Renamed' }, rig.core.dashboard)
  expect(rig.bot.of('createForumTopic')).toHaveLength(2)
})

test('retitle that finds the topic of an ended conversation gone drops the mapping', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Fix', status: 'closed' })
  rig.core.conversations.push(c)
  await rig.topics.ensure(c.id)
  rig.bot.script('editForumTopic', GONE)
  await rig.topics.retitle({ ...c, title: 'Renamed' }, rig.core.dashboard)
  expect(rig.bot.of('createForumTopic')).toHaveLength(1)
  expect(await rig.core.ctx.refs.external('conversation', c.id)).toBeUndefined()
})

test('another retitle failure is logged and does not throw', async () => {
  const rig = rigged()
  const c = conversation(1, { title: 'Fix' })
  rig.core.conversations.push(c)
  await rig.topics.ensure(c.id)
  rig.bot.script('editForumTopic', { status: 500, description: 'boom' })
  await rig.topics.retitle({ ...c, title: 'Renamed' }, rig.core.dashboard)
  expect(rig.core.rigged.logged.some((entry) => entry.level === 'warn')).toBe(true)
  await rig.topics.retitle({ ...c, title: 'Renamed' }, rig.core.dashboard)
  expect(rig.bot.of('editForumTopic')).toHaveLength(2)
})

test('only non-Claude sessions get the provider label before the title', async () => {
  const rig = rigged()
  const caps = {
    accounts: false,
    usage: false,
    context: true,
    handoff: false,
    rollover: false,
    compact: false,
    terminal: false,
    resume: true,
    pastSessions: true,
    subagents: false,
    login: false,
  }
  const providers = [
    { id: 'claude', label: 'Claude', capabilities: { ...caps, accounts: true } },
    { id: 'gemini', label: 'Gemini', capabilities: caps },
  ]
  rig.core.dashboard = { ...rig.core.dashboard, machines: [machine('m1', 'Laptop', { providers })] }
  const claude = conversation(1, { title: 'Fix', cwd: '/work/app', machineId: 'm1', provider: 'claude' })
  const gemini = conversation(2, { title: 'Probe', cwd: '/work/app', machineId: 'm1', provider: 'gemini' })
  rig.core.conversations.push(claude, gemini)
  await rig.topics.ensure(claude.id)
  await rig.topics.ensure(gemini.id)
  expect(rig.bot.of('createForumTopic').map((call) => call.params.name)).toEqual(['💤 Fix · app', '💤 Gemini · Probe · app'])
})

test('an offline machine keeps the last known provider label in the topic title instead of the raw id', async () => {
  const rig = rigged()
  rig.core.dashboard = {
    ...rig.core.dashboard,
    machines: [{ ...machine('m1', 'Laptop', { providers: [] }), online: false, providerLabels: { gemini: 'Gemini' } }],
  }
  const gemini = conversation(2, { title: 'Probe', cwd: '/work/app', machineId: 'm1', provider: 'gemini' })
  rig.core.conversations.push(gemini)
  await rig.topics.ensure(gemini.id)
  expect(rig.bot.of('createForumTopic').map((call) => call.params.name)).toEqual(['💤 Gemini · Probe · app'])
})
