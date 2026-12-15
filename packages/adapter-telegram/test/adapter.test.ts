import { afterEach, expect, test } from 'bun:test'
import { cleanRigs, fakeCore, rejection } from '@scherff/sdk/testing'
import { createAdapter } from '../src/index'
import { FAKE_TOKEN, fakeBot, waitFor } from './support/fake-bot'
import type { FakeBot } from './support/fake-bot'

const bots: FakeBot[] = []

afterEach(async () => {
  for (const bot of bots.splice(0)) await bot.stop()
  cleanRigs()
})

function options(bot: FakeBot): Record<string, unknown> {
  return { token: FAKE_TOKEN, chatId: -100, ownerId: 1, apiBase: bot.url }
}

test('start returns before the first poll answers and stop ends the poll', async () => {
  const bot = fakeBot()
  bots.push(bot)
  bot.script('getUpdates', 'hang')
  const adapter = createAdapter(options(bot), { pollSeconds: 1 })
  const rigged = fakeCore().rigged
  const started = Date.now()
  await adapter.start(rigged.ctx)
  expect(Date.now() - started).toBeLessThan(1000)
  await waitFor(() => bot.of('getUpdates').length === 1, 'poll started')
  await adapter.stop()
})

test('starting and stopping posts nothing and sends no farewell', async () => {
  const bot = fakeBot()
  bots.push(bot)
  const adapter = createAdapter(options(bot), { pollSeconds: 1 })
  const rigged = fakeCore().rigged
  await adapter.start(rigged.ctx)
  await waitFor(() => bot.of('getUpdates').length > 0, 'poll started')
  await adapter.stop()
  const writes = ['sendMessage', 'sendDocument', 'sendPhoto', 'editMessageText', 'createForumTopic', 'pinChatMessage', 'deleteMessage']
  expect(bot.calls.filter((call) => writes.includes(call.method))).toEqual([])
})

test('starting twice is refused and the adapter can be restarted after stop', async () => {
  const bot = fakeBot()
  bots.push(bot)
  const adapter = createAdapter(options(bot), { pollSeconds: 1 })
  const rigged = fakeCore().rigged
  await adapter.start(rigged.ctx)
  expect((await rejection(adapter.start(rigged.ctx))).message).toContain('already started')
  await adapter.stop()
  await adapter.start(rigged.ctx)
  await adapter.stop()
})

test('the token never reaches the log', async () => {
  const bot = fakeBot()
  bots.push(bot)
  bot.script('getUpdates', { status: 400, description: `Bad Request: ${FAKE_TOKEN}` })
  const adapter = createAdapter(options(bot), { pollSeconds: 1, sleep: () => Bun.sleep(1) })
  const rigged = fakeCore().rigged
  await adapter.start(rigged.ctx)
  await waitFor(() => rigged.logged.some((entry) => entry.level === 'error'), 'logged failure')
  await adapter.stop()
  expect(JSON.stringify(rigged.logged)).not.toContain(FAKE_TOKEN)
  expect(JSON.stringify(rigged.logged)).toContain('<token>')
})
