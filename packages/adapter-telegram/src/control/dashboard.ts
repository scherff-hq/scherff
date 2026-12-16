import type { AdapterContext, DashboardState, Locale } from '@scherff/sdk'
import type { BotApi, Keyboard } from '../bot/api'
import { TelegramError } from '../bot/errors'
import type { Deliverer } from '../sync/deliver'
import type { EventHandlers } from '../sync/events'
import { createStatusThrottle } from '../sync/status-throttle'
import type { StatusThrottle } from '../sync/status-throttle'
import { renderDashboard } from './render'
import type { ShortKeys } from './short-keys'
import { controlConversationId, loadControl, saveControl } from './topic'

const DASHBOARD_WINDOW_MS = 2000
const HEAL_COOLDOWN_MS = 30_000
const THROTTLE_KEY = 'dashboard'
const PING = '👉'

export interface ControlDeps {
  api: BotApi
  ctx: AdapterContext
  deliverer: Deliverer
  keys: ShortKeys
  chatId: number
  locale: Locale
  now: () => number
  sleep: (ms: number) => Promise<void>
  webLogin?: boolean
}

export interface Control {
  handlers: EventHandlers
  start(): void
  ensure(): Promise<void>
  toBottom(): Promise<void>
  ping(conversationId: string): Promise<boolean>
  resolve: ShortKeys['resolve']
  stop(): Promise<void>
}

interface Shown {
  messageId: number
  key: string
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function messageGone(error: unknown): boolean {
  return error instanceof TelegramError && error.kind === 'message_gone'
}

class ControlDashboard implements Control {
  private shown: Shown | undefined
  private healedAt: number | undefined
  private starting: Promise<void> = Promise.resolve()
  private readonly throttle: StatusThrottle<DashboardState>

  constructor(private readonly deps: ControlDeps) {
    this.throttle = createStatusThrottle({
      now: deps.now,
      sleep: deps.sleep,
      windowMs: DASHBOARD_WINDOW_MS,
      onError: (error) => {
        deps.ctx.log({ level: 'error', message: 'telegram dashboard edit failed', data: { error: reason(error) } })
      },
    })
  }

  readonly handlers: EventHandlers = {
    event: async (event) => {
      if (event.type === 'dashboard.updated') await this.throttle.submit(THROTTLE_KEY, event.state, (state) => this.refresh(state))
      else if (event.type === 'conversation.opened' && event.conversation.kind === 'control') await this.ensure()
    },
    resync: () => this.ensure(),
  }

  readonly resolve: ShortKeys['resolve'] = (key) => this.deps.keys.resolve(key)

  start(): void {
    this.starting = this.ensure().catch((error: unknown) => {
      this.deps.ctx.log({ level: 'error', message: 'telegram control topic not ready', data: { error: reason(error) } })
    })
  }

  async ensure(): Promise<void> {
    await this.refresh(await this.deps.ctx.dashboard())
    this.throttle.touch(THROTTLE_KEY)
  }

  async toBottom(): Promise<void> {
    const { ctx, deliverer } = this.deps
    const id = await controlConversationId(ctx)
    if (id === undefined) return
    const state = await ctx.dashboard()
    await deliverer.deliver(id, () => deliverer.inTopic(id, (threadId) => this.moveDown(threadId, state)))
  }

  async ping(conversationId: string): Promise<boolean> {
    const { api, ctx, deliverer, chatId } = this.deps
    if (!(await ctx.conversations()).some((conversation) => conversation.id === conversationId)) return false
    await deliverer.deliver(conversationId, () =>
      deliverer.inTopic(conversationId, async (threadId) => {
        await api.sendMessage({ chatId, threadId, text: PING, silent: true })
      }),
    )
    return true
  }

  async stop(): Promise<void> {
    this.throttle.stop()
    await this.starting
  }

  private async refresh(state: DashboardState): Promise<void> {
    const { ctx, deliverer } = this.deps
    const id = await controlConversationId(ctx)
    if (id === undefined) return
    await deliverer.deliver(id, () => deliverer.inTopic(id, (threadId) => this.place(threadId, state)))
  }

  private async place(threadId: number, state: DashboardState): Promise<void> {
    const { api, ctx, chatId, locale, now, keys } = this.deps
    const view = renderDashboard(state, locale, now(), this.deps.webLogin === true)
    const keyboard = keys.keyboard(view.rows)
    const key = JSON.stringify({ html: view.html, keyboard })
    const saved = await loadControl(ctx.kv)
    if (saved?.threadId === threadId) {
      if (this.shown?.messageId === saved.messageId && this.shown.key === key) return
      try {
        await api.editMessageText({ chatId, messageId: saved.messageId, text: view.html, keyboard })
        this.shown = { messageId: saved.messageId, key }
        await keys.save()
        return
      } catch (error) {
        if (!messageGone(error)) throw error
        if (this.recentlyHealed()) {
          this.shown = { messageId: saved.messageId, key }
          ctx.log({ level: 'error', message: 'telegram dashboard message deleted again within 30 s, not resent' })
          return
        }
        this.healedAt = now()
      }
    }
    await this.post(threadId, view.html, keyboard, key)
  }

  private recentlyHealed(): boolean {
    return this.deps.now() - (this.healedAt ?? Number.NEGATIVE_INFINITY) < HEAL_COOLDOWN_MS
  }

  private async post(threadId: number, text: string, keyboard: Keyboard, key: string): Promise<number> {
    const { api, ctx, chatId, keys } = this.deps
    const messageId = await api.sendMessage({ chatId, threadId, text, silent: true, noPreview: true, keyboard })
    this.shown = { messageId, key }
    await saveControl(ctx.kv, { threadId, messageId })
    await keys.save()
    try {
      await api.pinChatMessage(chatId, messageId)
    } catch (error) {
      ctx.log({ level: 'warn', message: 'telegram dashboard not pinned', data: { error: reason(error) } })
    }
    return messageId
  }

  private async moveDown(threadId: number, state: DashboardState): Promise<void> {
    const { api, ctx, chatId, locale, now, keys } = this.deps
    const saved = await loadControl(ctx.kv)
    const view = renderDashboard(state, locale, now(), this.deps.webLogin === true)
    const keyboard = keys.keyboard(view.rows)
    const messageId = await this.post(threadId, view.html, keyboard, JSON.stringify({ html: view.html, keyboard }))
    if (saved?.threadId === threadId && saved.messageId !== messageId) await api.deleteMessage(chatId, saved.messageId)
  }
}

export function createControl(deps: ControlDeps): Control {
  return new ControlDashboard(deps)
}
