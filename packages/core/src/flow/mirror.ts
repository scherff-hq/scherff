import type { MirrorEvent } from '@scherff/protocol'
import type { HubSession } from '../sessions/directory'
import { post } from './context'
import type { FlowDeps } from './context'
import type { Done } from './done'
import { StatusCard } from './status-card'

const PROMPT_LIMIT = 3500

interface Cards {
  current?: StatusCard
  previous?: StatusCard
}

export interface MirrorHooks {
  tooLong(s: HubSession): Promise<void>
}

function clipText(text: string, max: number): string {
  const chars = Array.from(text.trim())
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}

export class Mirror {
  private readonly cards = new Map<string, Cards>()

  constructor(
    private readonly deps: FlowDeps,
    private readonly done: Done,
    private readonly hooks: MirrorHooks,
  ) {}

  async run(s: HubSession, events: MirrorEvent[]): Promise<void> {
    for (const ev of events) await this.one(s, ev)
  }

  rotate(key: string): void {
    const cards = this.cards.get(key)
    if (cards?.current === undefined) return
    cards.previous = cards.current
    delete cards.current
  }

  forget(key: string): void {
    this.cards.delete(key)
  }

  private async one(s: HubSession, ev: MirrorEvent): Promise<void> {
    switch (ev.kind) {
      case 'text':
        await post(this.deps, s, { blocks: [{ type: 'markdown', text: ev.text }] })
        return
      case 'prompt':
        await post(this.deps, s, { author: { kind: 'user' }, origin: 'terminal', blocks: [{ type: 'markdown', text: clipText(ev.text, PROMPT_LIMIT) }] })
        return
      case 'thought':
        await this.thought(s, ev.text)
        return
      case 'limit':
        await this.done.quota(s, ev.id)
        return
      case 'too_long':
        this.deps.directory.markIdle(s.key)
        await this.done.contextFull(s, ev.id)
        await this.hooks.tooLong(s)
        return
      default:
        await this.tool(s, ev)
    }
  }

  private async thought(s: HubSession, text: string): Promise<void> {
    const quote = text.trim()
    if (quote === '' || (await this.deps.store.settings.mirror()) !== 'full') return
    await post(this.deps, s, { blocks: [{ type: 'quote', text: quote }] })
  }

  private async tool(s: HubSession, ev: Extract<MirrorEvent, { kind: 'tool_call' | 'tool_result' }>): Promise<void> {
    const level = await this.deps.store.settings.mirror()
    const conversationId = s.conversationId
    if (level === 'text' || conversationId === undefined) return
    const cards = this.cardsOf(s.key)
    if (ev.kind === 'tool_call') {
      cards.current ??= new StatusCard(conversationId, this.deps.records)
      await cards.current.add(ev)
      return
    }
    const owner = [cards.current, cards.previous].find((card) => card?.has(ev.id) === true)
    await owner?.add(ev)
    if (level !== 'full') return
    await post(this.deps, s, { blocks: [{ type: 'code', text: ev.output }] })
  }

  private cardsOf(key: string): Cards {
    const existing = this.cards.get(key)
    if (existing !== undefined) return existing
    const created: Cards = {}
    this.cards.set(key, created)
    return created
  }
}
