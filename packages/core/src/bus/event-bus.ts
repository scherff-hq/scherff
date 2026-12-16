import type { CoreEvent } from '@scherff/sdk'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export type NewEvent = DistributiveOmit<CoreEvent, 'seq' | 'at'>

export type EventHandler = (event: CoreEvent) => Promise<void> | void

export interface EventBus {
  publish(event: NewEvent): Promise<CoreEvent>
  subscribe(since: number, handler: EventHandler): () => void
  oldestSeq(): number
}

export interface EventBusOptions {
  store: Store
  clock: Clock
  log: (scope: string) => (e: unknown) => void
}

const BATCH = 200

const TRANSIENT_QUEUE_MAX = 500

const RETRY_MS = 1000

const isTransient = (type: string): boolean => type.startsWith('term.')

class Subscription {
  private running = false
  private dirty = false
  private closed = false
  private retry: unknown
  private readonly transient: CoreEvent[] = []

  constructor(
    private cursor: number,
    private handler: (event: CoreEvent) => Promise<void> | void,
    private store: Store,
    private clock: Clock,
    private log: (e: unknown) => void,
  ) {}

  isClosed(): boolean {
    return this.closed
  }

  private isDirty(): boolean {
    return this.dirty
  }

  close(): void {
    this.closed = true
    if (this.retry !== undefined) this.clock.clearTimeout(this.retry)
    this.retry = undefined
  }

  offer(event: CoreEvent): void {
    this.transient.push(event)
    if (this.transient.length > TRANSIENT_QUEUE_MAX) this.collapse()
    void this.wake()
  }

  private collapse(): void {
    const seq = this.transient.at(-1)?.seq ?? 0
    const streams = new Set<string>()
    for (const event of this.transient) if ('streamId' in event) streams.add(event.streamId)
    this.transient.length = 0
    for (const streamId of streams) this.transient.push({ type: 'term.end', streamId, seq, at: this.clock.now() })
  }

  private scheduleRetry(): void {
    if (this.closed || this.retry !== undefined) return
    this.retry = this.clock.setTimeout(() => {
      this.retry = undefined
      void this.wake()
    }, RETRY_MS)
  }

  async wake(): Promise<void> {
    if (this.running) {
      this.dirty = true
      return
    }
    this.running = true
    try {
      do {
        this.dirty = false
        while (await this.step()) continue
        await this.flushTransient()
      } while (this.isDirty() && !this.isClosed())
    } catch (e) {
      this.log(e)
      this.scheduleRetry()
    } finally {
      this.running = false
    }
  }

  private async flushTransient(before = Number.POSITIVE_INFINITY): Promise<void> {
    while (!this.isClosed() && (this.transient[0]?.seq ?? before) < before) {
      const event = this.transient.shift()
      if (event !== undefined) await this.deliver(event)
    }
  }

  private async step(): Promise<boolean> {
    if (this.isClosed()) return false
    const floor = await this.store.events.floor()
    if (this.cursor < floor) {
      this.cursor = floor
      await this.deliver({ type: 'resync', seq: floor, at: this.clock.now() })
    }
    const batch = await this.store.events.after(this.cursor, BATCH)
    for (const event of batch) {
      if (this.isClosed()) return false
      await this.flushTransient(event.seq)
      this.cursor = event.seq
      await this.deliver(event)
    }
    return batch.length === BATCH
  }

  private async deliver(event: CoreEvent): Promise<void> {
    try {
      await this.handler(event)
    } catch (e) {
      this.log(e)
    }
  }
}

export async function createEventBus(options: EventBusOptions): Promise<EventBus> {
  const { store, clock } = options
  const log = options.log('bus')
  const subscriptions = new Set<Subscription>()
  let floor = await store.events.floor()
  let tail: Promise<unknown> = Promise.resolve()
  let head = await store.events.last()

  store.onSweep(async () => {
    floor = await store.events.floor()
  })

  const write = async (event: NewEvent): Promise<CoreEvent> => {
    const { type, ...data } = event
    const at = clock.now()
    const seq = await store.events.append(type, data, at)
    head = seq
    return { ...event, seq, at }
  }

  return {
    async publish(event) {
      if (isTransient(event.type)) {
        const transient: CoreEvent = { ...event, seq: head, at: clock.now() }
        for (const subscription of subscriptions) subscription.offer(transient)
        return transient
      }
      const written = tail.then(() => write(event))
      tail = written.catch(() => undefined)
      const published = await written
      for (const subscription of subscriptions) void subscription.wake()
      return published
    },
    subscribe(since, handler) {
      const subscription = new Subscription(since, handler, store, clock, log)
      subscriptions.add(subscription)
      void subscription.wake()
      return () => {
        subscription.close()
        subscriptions.delete(subscription)
      }
    },
    oldestSeq: () => floor + 1,
  }
}
