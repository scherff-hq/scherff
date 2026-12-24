import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanRigs, conversation } from '@scherff/sdk/testing'
import { createAdapter } from '../../src/index'
import { FAKE_TOKEN, fakeBot, waitFor } from '../support/fake-bot'
import type { FakeBot } from '../support/fake-bot'
import type { FakeCore } from '@scherff/sdk/testing'
import { fakeCore } from '@scherff/sdk/testing'

const stops: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
  cleanRigs()
})

async function running(core: FakeCore, bot: FakeBot): Promise<void> {
  const adapter = createAdapter({ token: FAKE_TOKEN, chatId: -100, ownerId: 1, apiBase: bot.url }, { pollSeconds: 1, now: () => 1 })
  await adapter.start(core.ctx)
  stops.push(async () => {
    await adapter.stop()
    await bot.stop()
  })
  await Bun.sleep(5)
}

async function withThread(core: FakeCore, n: number, extra = {}): Promise<ReturnType<typeof conversation>> {
  const c = conversation(n, { title: `Chat ${String(n)}`, cwd: '/w/app', ...extra })
  core.conversations.push(c)
  await core.ctx.refs.put('conversation', c.id, String(600 + n))
  return c
}

test('no topic is created for conversation.opened alone', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  await running(core, bot)
  core.emit({ type: 'conversation.opened', conversation: conversation(1) })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'event handled')
  expect(bot.of('createForumTopic')).toHaveLength(0)
})

test('a rollover closes the old topic and the successor is a separate conversation with its own topic', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  const base = await withThread(core, 1, { title: 'base' })
  const next = conversation(2, { title: 'base 2', cwd: '/w/app', rolledFrom: base.id })
  core.conversations.push(next)
  await running(core, bot)
  core.emit({ type: 'conversation.closed', conversation: { ...base, status: 'closed' } })
  await waitFor(() => bot.of('closeForumTopic').length === 1, 'topic closed')
  expect(bot.of('closeForumTopic')[0]?.params).toMatchObject({ message_thread_id: 601 })
  expect(await core.ctx.refs.external('conversation', next.id)).toBeUndefined()
})

test('a close without a successor leaves the topic open', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  const c = await withThread(core, 1)
  await running(core, bot)
  core.emit({ type: 'conversation.closed', conversation: { ...c, status: 'closed' } })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'event handled')
  expect(bot.of('closeForumTopic')).toHaveLength(0)
})

test('conversation.updated retitles the topic', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  const c = await withThread(core, 1)
  await running(core, bot)
  core.emit({ type: 'conversation.updated', conversation: { ...c, title: 'Renamed' } })
  await waitFor(() => bot.of('editForumTopic').length === 1, 'retitled')
  expect(bot.of('editForumTopic')[0]?.params).toMatchObject({ message_thread_id: 601, name: '💤 Renamed · app' })
})

test('a dashboard update retitles the sleeping and the waking topics', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  const c = await withThread(core, 1, { machineId: 'm1' })
  await running(core, bot)
  const session = {
    conversationId: c.id,
    title: c.title,
    status: 'idle',
    machineId: 'm1',
    machineName: 'M',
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
  }
  core.emit({ type: 'dashboard.updated', state: { ...core.dashboard, sessions: [session] } })
  await waitFor(() => bot.of('editForumTopic').length === 1, 'awake title')
  expect(bot.of('editForumTopic')[0]?.params.name).toBe('Chat 1 · app')
  core.emit({ type: 'dashboard.updated', state: { ...core.dashboard, sessions: [] } })
  await waitFor(() => bot.of('editForumTopic').length === 2, 'sleep title')
  expect(bot.of('editForumTopic')[1]?.params.name).toBe('💤 Chat 1 · app')
})

test('a dashboard update that changes no title looks up no topic', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  await withThread(core, 1)
  core.conversations.push(conversation(2))
  await running(core, bot)
  core.emit({ type: 'dashboard.updated', state: core.dashboard })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'first handled')
  expect(bot.of('editForumTopic')).toHaveLength(1)
  const lookups = spyOn(core.ctx.refs, 'external')
  core.emit({ type: 'dashboard.updated', state: core.dashboard })
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'second handled')
  expect(lookups.mock.calls.filter(([kind]) => kind === 'conversation')).toEqual([])
  expect(bot.of('editForumTopic')).toHaveLength(1)
})

test('resync re-titles from the conversation list and sends no message', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  await withThread(core, 1)
  await withThread(core, 2)
  core.floor = 4
  await core.rigged.ctx.kv.put('cursor', 1)
  await running(core, bot)
  await waitFor(() => bot.of('editForumTopic').length === 2, 'both retitled')
  expect(bot.of('sendMessage')).toHaveLength(0)
  expect(bot.of('createForumTopic')).toHaveLength(0)
})

test('a restart keeps editing the same topic instead of creating one', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  const c = await withThread(core, 1)
  await running(core, bot)
  core.emit({ type: 'conversation.updated', conversation: { ...c, title: 'A' } })
  await waitFor(() => bot.of('editForumTopic').length === 1, 'edited')
  await stops.pop()?.()
  const again = fakeBot()
  await running(core, again)
  core.emit({ type: 'conversation.updated', conversation: { ...c, title: 'B' } })
  await waitFor(() => again.of('editForumTopic').length === 1, 'edited again')
  expect(again.of('createForumTopic')).toHaveLength(0)
  expect(again.of('editForumTopic')[0]?.params.message_thread_id).toBe(601)
})
