import type { Ulid } from '@scherff/sdk'
import type { Records } from '../bus/records'

export interface CardCall {
  id: string
  tool: string
  summary: string
  state: 'running' | 'done' | 'error'
}

export type CardEvent = { kind: 'tool_call'; id: string; tool: string; summary: string } | { kind: 'tool_result'; id: string; isError: boolean }

export class StatusCard {
  private readonly calls: CardCall[] = []
  private messageId: Ulid | undefined

  constructor(
    private readonly conversationId: Ulid,
    private readonly records: Records,
  ) {}

  has(id: string): boolean {
    return this.calls.some((c) => c.id === id)
  }

  summary(id: string): string | undefined {
    return this.calls.find((c) => c.id === id)?.summary
  }

  async add(ev: CardEvent): Promise<void> {
    if (ev.kind === 'tool_call') {
      this.calls.push({ id: ev.id, tool: ev.tool, summary: ev.summary, state: 'running' })
    } else {
      const call = this.calls.find((c) => c.id === ev.id)
      if (call === undefined) return
      call.state = ev.isError ? 'error' : 'done'
    }
    const blocks = [{ type: 'status' as const, calls: this.calls.map((c) => ({ ...c })) }]
    if (this.messageId === undefined) {
      const message = await this.records.createMessage({ conversationId: this.conversationId, author: { kind: 'session' }, blocks })
      this.messageId = message.id
      return
    }
    await this.records.updateMessage(this.messageId, { blocks })
  }
}
