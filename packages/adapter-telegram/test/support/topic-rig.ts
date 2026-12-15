import { fakeCore } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'
import { createBotApi } from '../../src/bot/api'
import { createTopics } from '../../src/topics/topics'
import type { Topics } from '../../src/topics/topics'
import { FAKE_TOKEN, fakeBot } from './fake-bot'
import type { FakeBot } from './fake-bot'

export const CHAT = -1001

export interface TopicRig {
  bot: FakeBot
  core: FakeCore
  topics: Topics
  clock: { now: number }
}

export function topicRig(): TopicRig {
  const bot = fakeBot()
  const core = fakeCore()
  const clock = { now: 1_000_000 }
  const api = createBotApi({ token: FAKE_TOKEN, apiBase: bot.url })
  const topics = createTopics({ api, ctx: core.ctx, chatId: CHAT, locale: 'en', now: () => clock.now })
  return { bot, core, topics, clock }
}
