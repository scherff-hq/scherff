import type { Ulid } from '@scherff/sdk'
import type { EventBus } from '../bus/event-bus'
import type { Store } from '../store/store'

interface Pending {
  machineId: string
  tag?: string
}

export interface LaunchRefsDeps {
  store: Store
  bus: EventBus
}

export class LaunchRefs {
  private readonly pending = new Map<string, Pending>()

  constructor(private readonly deps: LaunchRefsDeps) {}

  begin(ref: string, machineId: string): void {
    this.pending.set(ref, { machineId })
  }

  async tagged(ref: string, tag: string): Promise<void> {
    const entry = this.pending.get(ref)
    if (entry === undefined) return
    entry.tag = tag
    const found = await this.deps.store.conversations.findByTag(entry.machineId, tag)
    if (found !== undefined) await this.settle(ref, found.id)
  }

  async bound(machineId: string, tag: string, conversationId: Ulid): Promise<void> {
    for (const [ref, entry] of [...this.pending]) {
      if (entry.machineId === machineId && entry.tag === tag) await this.settle(ref, conversationId)
    }
  }

  async failed(ref: string): Promise<void> {
    await this.settle(ref, undefined)
  }

  private async settle(ref: string, conversationId: Ulid | undefined): Promise<void> {
    if (!this.pending.delete(ref)) return
    await this.deps.bus.publish({ type: 'session.launched', ref, ...(conversationId === undefined ? {} : { conversationId }) })
  }
}
