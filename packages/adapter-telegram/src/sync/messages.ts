import { isFinishedChatAnswer, isUnfinishedChatAnswer } from '@scherff/sdk'
import type { AdapterContext, CoreEvent, Locale, Message } from '@scherff/sdk'
import type { BotApi } from '../bot/api'
import { TelegramError } from '../bot/errors'
import type { Topics } from '../topics/topics'
import { Deliverer } from './deliver'
import type { Outcome } from './deliver'
import type { EventHandlers } from './events'
import { sendFile, sendToolOutput } from './files'
import { formatMessageRef, parseMessageRef } from './message-ref'
import type { MessageRef } from './message-ref'
import { indexMessage, pruneIndex, unindexMessage } from './message-index'
import { buildPlan, hasScreen, isEcho } from './plan'
import type { Plan } from './plan'
import { findMessage, parkedEntries, parkMessage, unparkMessage } from './parked'
import { createStatusThrottle } from './status-throttle'
import type { StatusThrottle } from './status-throttle'
import { createShownState } from './shown-state'
import type { ShownState } from './shown-state'
import { createToolMemory } from './tool-memory'
import type { ToolMemory } from './tool-memory'

export interface MirrorConfig {
  api: BotApi
  ctx: AdapterContext
  topics: Topics
  chatId: number
  locale: Locale
  tableWidth: number
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const PRUNE_EVERY_MS = 60 * 60 * 1000

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function vanished(error: unknown): boolean {
  return error instanceof TelegramError && (error.kind === 'message_gone' || error.kind === 'topic_gone')
}

function isStatus(message: Message): boolean {
  return message.blocks.some((block) => block.type === 'status')
}

export class MessageMirror {
  private readonly memory: ToolMemory = createToolMemory()
  private readonly shown: ShownState = createShownState()
  readonly deliverer: Deliverer
  private readonly throttle: StatusThrottle<Message>
  private readonly pending = new Map<string, Message>()
  private readonly parked = new Set<string>()
  private prunedAt: number | undefined

  constructor(private readonly config: MirrorConfig) {
    this.deliverer = new Deliverer({ ctx: config.ctx, topics: config.topics, sleep: config.sleep })
    this.throttle = createStatusThrottle({
      now: config.now,
      sleep: config.sleep,
      onError: (error) => {
        config.ctx.log({ level: 'error', message: 'telegram status edit failed', data: { error: reason(error) } })
      },
    })
  }

  readonly handlers: EventHandlers = {
    event: async (event: CoreEvent) => {
      if (event.type === 'message.created') await this.created(event.message)
      else if (event.type === 'message.updated') await this.updated(event.message)
      else if (event.type === 'message.deleted') await this.deleted(event.id, event.conversationId)
    },
    resync: () => Promise.resolve(),
  }

  async stop(): Promise<void> {
    this.throttle.stop()
    await this.deliverer.stop()
  }

  async restore(): Promise<void> {
    const { ctx } = this.config
    for (const entry of await parkedEntries(ctx.kv)) {
      const message = (await ctx.refs.external('message', entry.id)) === undefined ? await findMessage(ctx, entry.conversationId, entry.id) : undefined
      if (message === undefined || message.deletedAt !== undefined) {
        await unparkMessage(ctx.kv, entry.id)
        continue
      }
      this.parked.add(message.id)
      this.pending.set(message.id, message)
      this.deliverer
        .deliver(message.conversationId, () => this.attempt(message.id))
        .catch((error: unknown) => {
          ctx.log({ level: 'error', message: 'telegram restored message failed', data: { error: reason(error) } })
        })
    }
  }

  private async created(message: Message): Promise<void> {
    this.memory.remember(message)
    this.shown.note(message)
    if (isEcho(message) || isUnfinishedChatAnswer(message)) return
    this.pending.set(message.id, message)
    if (isStatus(message)) this.throttle.touch(message.id)
    await this.deliverer.deliver(message.conversationId, () => this.attempt(message.id))
  }

  private async attempt(id: string): Promise<Outcome> {
    const { ctx } = this.config
    const message = this.pending.get(id)
    if (message === undefined) return 'sent'
    let outcome: Outcome
    try {
      outcome = await this.create(message, await this.planOf(message))
    } catch (error) {
      this.pending.delete(id)
      throw error
    }
    if (outcome === 'wait') {
      if (!this.parked.has(id)) await parkMessage(ctx.kv, message)
      this.parked.add(id)
      return outcome
    }
    const latest = this.pending.get(id)
    this.pending.delete(id)
    if (this.parked.delete(id)) await unparkMessage(ctx.kv, id)
    if (outcome === 'sent' && latest !== undefined && latest !== message) await this.edit(latest)
    return outcome
  }

  private async updated(message: Message): Promise<void> {
    this.memory.remember(message)
    if (isEcho(message) || isUnfinishedChatAnswer(message) || this.shown.unchanged(message)) return
    if (this.pending.has(message.id)) {
      this.pending.set(message.id, message)
      return
    }
    if ((await this.config.ctx.refs.external('message', message.id)) === undefined) {
      if (isFinishedChatAnswer(message)) await this.created(message)
      return
    }
    const run = (latest: Message): Promise<void> => this.deliverer.deliver(latest.conversationId, () => this.edit(latest))
    if (isStatus(message)) await this.throttle.submit(message.id, message, run)
    else await run(message)
  }

  private async deleted(id: string, conversationId: string): Promise<void> {
    this.throttle.forget(id)
    await this.deliverer.deliver(conversationId, () => this.remove(id))
  }

  private async planOf(message: Message): Promise<Plan> {
    const { locale, tableWidth, ctx, now } = this.config
    const finished = this.memory.lastFinished(message.conversationId)
    return buildPlan(message, { locale, tableWidth, dashboard: await ctx.dashboard(), now: now(), ...(finished === undefined ? {} : { finished }) })
  }

  private async sendParts(plan: Plan, threadId: number, from: number): Promise<number[]> {
    const ids: number[] = []
    for (const [index, text] of plan.parts.entries()) {
      if (index < from) continue
      const last = index === plan.parts.length - 1
      const keyboard = last && plan.keyboard.length > 0 ? { keyboard: plan.keyboard } : {}
      ids.push(await this.config.api.sendMessage({ chatId: this.config.chatId, threadId, text, silent: plan.silent, ...keyboard }))
    }
    return ids
  }

  private async sendFiles(plan: Plan, threadId: number): Promise<number[]> {
    const { api, ctx, chatId } = this.config
    const target = { chatId, threadId, silent: plan.silent }
    const ids: number[] = []
    for (const file of plan.files) {
      const content = await ctx.files.read(file.fileId)
      if (content === undefined) {
        ctx.log({ level: 'warn', message: 'telegram file is no longer available', data: { fileId: file.fileId } })
        continue
      }
      ids.push(await sendFile(api, target, { name: file.name, ...(file.caption === undefined ? {} : { caption: file.caption }) }, content))
    }
    if (plan.output !== undefined) ids.push(await sendToolOutput(api, target, plan.output.name, plan.output.content, plan.output.caption))
    return ids
  }

  private async create(message: Message, plan: Plan): Promise<Outcome> {
    if (plan.parts.length === 0 && plan.files.length === 0 && plan.output === undefined) return 'sent'
    return this.deliverer.inTopic(message.conversationId, async (threadId) => {
      const text = await this.sendParts(plan, threadId, 0)
      const files = await this.sendFiles(plan, threadId)
      await this.config.ctx.refs.put('message', message.id, formatMessageRef({ text, files }))
      await this.index(message, [...text, ...files])
    })
  }

  private async index(message: Message, ids: number[]): Promise<void> {
    const { ctx, now } = this.config
    if (this.prunedAt === undefined || now() - this.prunedAt >= PRUNE_EVERY_MS) {
      this.prunedAt = now()
      await pruneIndex(ctx.kv, ctx.messageRetentionDays, now())
    }
    await indexMessage(ctx.kv, message.id, ids, hasScreen(message), now())
  }

  private async removeChunks(ids: number[]): Promise<void> {
    for (const id of ids) await this.config.api.deleteMessage(this.config.chatId, id)
    await unindexMessage(this.config.ctx.kv, ids)
  }

  private async editChunks(plan: Plan, ref: MessageRef): Promise<boolean> {
    const shared = Math.min(ref.text.length, plan.parts.length)
    try {
      for (let index = 0; index < shared; index += 1) {
        const last = index === plan.parts.length - 1
        await this.config.api.editMessageText({
          chatId: this.config.chatId,
          messageId: ref.text[index] ?? 0,
          text: plan.parts[index] ?? '',
          keyboard: last ? plan.keyboard : null,
        })
      }
    } catch (error) {
      if (!vanished(error)) throw error
      return false
    }
    return true
  }

  private async edit(message: Message): Promise<Outcome> {
    const { ctx } = this.config
    const stored = await ctx.refs.external('message', message.id)
    if (stored === undefined) return 'sent'
    const plan = await this.planOf(message)
    if (plan.parts.length === 0) return 'sent'
    const ref = parseMessageRef(stored)
    if (!(await this.editChunks(plan, ref))) {
      await ctx.refs.drop('message', message.id)
      await unindexMessage(ctx.kv, [...ref.text, ...ref.files])
      ctx.log({ level: 'warn', message: 'telegram message is gone, edit skipped', data: { messageId: message.id } })
      return 'sent'
    }
    await this.removeChunks(ref.text.slice(plan.parts.length))
    const text = ref.text.slice(0, plan.parts.length)
    if (plan.parts.length > ref.text.length) {
      const outcome = await this.deliverer.inTopic(message.conversationId, async (threadId) => {
        text.push(...(await this.sendParts({ ...plan, silent: true }, threadId, ref.text.length)))
      })
      if (outcome !== 'sent') return outcome
    }
    await ctx.refs.put('message', message.id, formatMessageRef({ text, files: ref.files }))
    await this.index(message, text)
    return 'sent'
  }

  private async remove(id: string): Promise<Outcome> {
    const { ctx } = this.config
    const stored = await ctx.refs.external('message', id)
    if (stored === undefined) return 'sent'
    const ref = parseMessageRef(stored)
    await this.removeChunks([...ref.text, ...ref.files])
    await ctx.refs.drop('message', id)
    return 'sent'
  }
}
