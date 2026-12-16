import type { AdapterContext } from '@scherff/sdk'
import { TelegramError } from '../bot/errors'
import { createChatQueue } from '../bot/queue'
import type { ChatQueue } from '../bot/queue'
import { isDeleted } from '../topics/deleted'
import type { Topics } from '../topics/topics'

export type Outcome = 'sent' | 'wait' | 'dropped'

const RETRY_MS = 10_000

export interface DeliverConfig {
  ctx: AdapterContext
  topics: Topics
  sleep: (ms: number) => Promise<void>
}

function isGone(error: unknown): boolean {
  return error instanceof TelegramError && error.kind === 'topic_gone'
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class Deliverer {
  private readonly lanes = new Map<string, ChatQueue>()
  private readonly parked = new Set<string>()
  private readonly running = new Set<Promise<unknown>>()
  private stopped = false
  private wake: () => void = () => undefined
  private readonly woken = new Promise<void>((resolve) => {
    this.wake = resolve
  })

  constructor(private readonly config: DeliverConfig) {}

  async inTopic(conversationId: string, run: (threadId: number) => Promise<void>): Promise<Outcome> {
    const { ctx, topics } = this.config
    if (await isDeleted(ctx.kv, conversationId)) return 'dropped'
    let threadId = await topics.ensure(conversationId)
    for (;;) {
      try {
        await run(threadId)
        return 'sent'
      } catch (error) {
        if (!isGone(error)) throw error
        const next = await topics.onGone(conversationId)
        if (next === undefined) return (await isDeleted(ctx.kv, conversationId)) ? 'dropped' : 'wait'
        threadId = next
      }
    }
  }

  deliver(conversationId: string, work: () => Promise<Outcome>): Promise<void> {
    const behindParked = this.parked.has(conversationId)
    const job = new Promise<void>((resolve, reject) => {
      let answered = false
      const done = this.lane(conversationId).run(() =>
        this.settle(conversationId, work, () => {
          answered = true
          resolve()
        }).catch((error: unknown) => {
          if (answered) this.config.ctx.log({ level: 'error', message: 'telegram parked message failed', data: { conversationId, error: reason(error) } })
          else reject(error instanceof Error ? error : new Error(reason(error), { cause: error }))
        }),
      )
      this.running.add(done)
      void done.finally(() => this.running.delete(done))
    })
    if (!behindParked) return job
    job.catch((error: unknown) => {
      this.config.ctx.log({ level: 'error', message: 'telegram queued message failed', data: { conversationId, error: reason(error) } })
    })
    return Promise.resolve()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.wake()
    await Promise.all([...this.running])
  }

  private halted(): boolean {
    return this.stopped
  }

  private lane(conversationId: string): ChatQueue {
    const existing = this.lanes.get(conversationId)
    if (existing !== undefined) return existing
    const created = createChatQueue()
    this.lanes.set(conversationId, created)
    return created
  }

  private async settle(conversationId: string, work: () => Promise<Outcome>, first: () => void): Promise<void> {
    const { ctx, sleep } = this.config
    let outcome = await work()
    first()
    if (outcome === 'dropped') {
      ctx.log({ level: 'warn', message: 'telegram topic of an ended conversation is gone, message not delivered', data: { conversationId } })
      return
    }
    if (outcome !== 'wait') return
    this.parked.add(conversationId)
    ctx.log({ level: 'warn', message: 'telegram topic is gone, message waits for a new topic', data: { conversationId } })
    try {
      while (outcome === 'wait') {
        await Promise.race([sleep(RETRY_MS), this.woken])
        if (this.halted()) return
        outcome = await work()
      }
    } finally {
      this.parked.delete(conversationId)
    }
    if (outcome === 'dropped')
      ctx.log({ level: 'warn', message: 'telegram topic of an ended conversation is gone, message not delivered', data: { conversationId } })
  }
}
