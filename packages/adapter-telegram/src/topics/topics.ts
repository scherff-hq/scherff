import type { AdapterContext, Conversation, DashboardState, Locale } from '@scherff/sdk'
import type { BotApi } from '../bot/api'
import { TelegramError } from '../bot/errors'
import { escapeHtml } from '../render/html'
import { isDeleted, markDeleted } from './deleted'
import { topicTitle } from './titles'

export interface TopicsConfig {
  api: BotApi
  ctx: AdapterContext
  chatId: number
  locale: Locale
  now?: () => number
}

export interface Topics {
  ensure(conversationId: string): Promise<number>
  retitle(conversation: Conversation, dashboard: DashboardState): Promise<void>
  onGone(conversationId: string): Promise<number | undefined>
  close(conversationId: string): Promise<void>
  reopen(conversationId: string): Promise<void>
}

const RECREATE_COOLDOWN_MS = 30_000

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isGone(error: unknown): boolean {
  return error instanceof TelegramError && error.kind === 'topic_gone'
}

function accountLine(conversation: Conversation, dashboard: DashboardState): string | undefined {
  const entry = dashboard.sessions.find((session) => session.conversationId === conversation.id)
  if (entry?.account === undefined) return undefined
  const accounts = dashboard.machines.find((machine) => machine.id === entry.machineId)?.accounts[entry.provider] ?? []
  if (accounts.length < 2) return undefined
  const label = accounts.find((account) => account.id === entry.account)?.label ?? entry.account
  return `👤 ${escapeHtml(label)}`
}

async function find(ctx: AdapterContext, conversationId: string): Promise<Conversation> {
  const found = (await ctx.conversations()).find((entry) => entry.id === conversationId)
  if (found === undefined) throw new Error(`Unknown conversation ${conversationId}`)
  return found
}

async function create(config: TopicsConfig, titles: Map<string, string>, conversationId: string): Promise<number> {
  const { api, ctx, chatId, locale } = config
  const conversation = await find(ctx, conversationId)
  const dashboard = await ctx.dashboard()
  const title = topicTitle(conversation, dashboard, locale)
  const threadId = await api.createForumTopic(chatId, title)
  await ctx.refs.put('conversation', conversation.id, String(threadId))
  titles.set(conversation.id, title)
  const line = accountLine(conversation, dashboard)
  if (line !== undefined) await api.sendMessage({ chatId, threadId, text: line, silent: true })
  return threadId
}

async function forgetTopic(ctx: AdapterContext, titles: Map<string, string>, conversationId: string): Promise<void> {
  await ctx.refs.drop('conversation', conversationId)
  titles.delete(conversationId)
}

async function switchTopic(
  ctx: AdapterContext,
  forget: (conversationId: string) => Promise<void>,
  conversationId: string,
  call: (threadId: number) => Promise<void>,
): Promise<void> {
  const stored = await ctx.refs.external('conversation', conversationId)
  if (stored === undefined) return
  try {
    await call(Number(stored))
  } catch (error) {
    if (!isGone(error)) throw error
    await forget(conversationId)
  }
}

export function createTopics(config: TopicsConfig): Topics {
  const { api, ctx, chatId, locale } = config
  const now = config.now ?? ((): number => Date.now())
  const creating = new Map<string, Promise<number>>()
  const titles = new Map<string, string>()
  const recreatedAt = new Map<string, number>()

  async function ensure(conversationId: string): Promise<number> {
    if (await isDeleted(ctx.kv, conversationId)) throw new Error(`Topic of ended conversation ${conversationId} was deleted`)
    const stored = await ctx.refs.external('conversation', conversationId)
    if (stored !== undefined) return Number(stored)
    const running = creating.get(conversationId)
    if (running !== undefined) return running
    const started = create(config, titles, conversationId).finally(() => creating.delete(conversationId))
    creating.set(conversationId, started)
    return started
  }

  const forget = (conversationId: string): Promise<void> => forgetTopic(ctx, titles, conversationId)

  async function onGone(conversationId: string): Promise<number | undefined> {
    if ((await find(ctx, conversationId)).status === 'closed') {
      await forget(conversationId)
      await markDeleted(ctx.kv, conversationId)
      return undefined
    }
    const last = recreatedAt.get(conversationId)
    if (last !== undefined && now() - last < RECREATE_COOLDOWN_MS) {
      ctx.log({ level: 'error', message: 'telegram topic deleted again within 30 s, not recreated', data: { conversationId } })
      return undefined
    }
    await forget(conversationId)
    recreatedAt.set(conversationId, now())
    return ensure(conversationId)
  }

  async function retitle(conversation: Conversation, dashboard: DashboardState): Promise<void> {
    const title = topicTitle(conversation, dashboard, locale)
    if (titles.get(conversation.id) === title) return
    titles.set(conversation.id, title)
    const stored = await ctx.refs.external('conversation', conversation.id)
    if (stored === undefined) return
    try {
      await api.editForumTopic(chatId, Number(stored), title)
    } catch (error) {
      titles.delete(conversation.id)
      if (isGone(error)) await onGone(conversation.id)
      else ctx.log({ level: 'warn', message: 'telegram topic not renamed', data: { conversationId: conversation.id, error: reason(error) } })
    }
  }

  const close = (conversationId: string): Promise<void> => switchTopic(ctx, forget, conversationId, (id) => api.closeForumTopic(chatId, id))
  const reopen = (conversationId: string): Promise<void> => switchTopic(ctx, forget, conversationId, (id) => api.reopenForumTopic(chatId, id))

  return { ensure, retitle, onGone, close, reopen }
}
