import { afterEach, expect, test } from 'bun:test'
import { cleanRigs, conversation, fakeCore } from '@scherff/sdk/testing'
import { createBotApi } from '../../src/bot/api'
import { createControl } from '../../src/control/dashboard'
import { createShortKeys } from '../../src/control/short-keys'
import { Deliverer } from '../../src/sync/deliver'
import { createTopics } from '../../src/topics/topics'
import { dashboardState, sessionEntry } from '../support/dashboard-state'
import { FAKE_TOKEN, fakeBot, waitFor } from '../support/fake-bot'

afterEach(cleanRigs)

const CHAT = -100

function rig() {
  const bot = fakeBot()
  const core = fakeCore()
  core.conversations.push(conversation(900, { kind: 'control', title: 'control' }))
  core.dashboard = dashboardState({ sessions: [sessionEntry(1)] })
  const api = createBotApi({ token: FAKE_TOKEN, apiBase: bot.url })
  const clock = { now: 1_000_000 }
  const never = (): Promise<void> => new Promise<void>(() => undefined)
  const topics = createTopics({ api, ctx: core.ctx, chatId: CHAT, locale: 'en', now: () => clock.now })
  const deliverer = new Deliverer({ ctx: core.ctx, topics, sleep: never })
  const control = createControl({
    api,
    ctx: core.ctx,
    deliverer,
    keys: createShortKeys(core.ctx.kv),
    chatId: CHAT,
    locale: 'en',
    now: () => clock.now,
    sleep: never,
  })
  return { bot, core, control, deliverer, clock }
}

test('moving the dashboard to the bottom sends a new one, pins it and deletes the old one', async () => {
  const { bot, core, control, deliverer } = rig()
  await control.ensure()
  await waitFor(() => bot.of('pinChatMessage').length === 1, 'pinned')
  await control.toBottom()
  expect(bot.of('sendMessage')).toHaveLength(2)
  expect(bot.of('pinChatMessage')).toHaveLength(2)
  expect(bot.of('pinChatMessage')[1]?.params.message_id).toBe(1002)
  expect(bot.of('deleteMessage')[0]?.params.message_id).toBe(1001)
  expect(core.rigged.store.get('control')).toEqual({ threadId: 501, messageId: 1002 })
  await control.stop()
  await deliverer.stop()
  await bot.stop()
})

test('moving to the bottom keeps going when the old message is already gone', async () => {
  const { bot, core, control, deliverer } = rig()
  await control.ensure()
  bot.script('deleteMessage', { status: 400, description: 'Bad Request: message to delete not found' })
  await control.toBottom()
  expect(core.rigged.store.get('control')).toEqual({ threadId: 501, messageId: 1002 })
  await control.stop()
  await deliverer.stop()
  await bot.stop()
})

test('moving to the bottom before any control conversation exists does nothing', async () => {
  const { bot, core, control, deliverer } = rig()
  core.conversations.length = 0
  await control.toBottom()
  expect(bot.calls).toHaveLength(0)
  await control.stop()
  await deliverer.stop()
  await bot.stop()
})
