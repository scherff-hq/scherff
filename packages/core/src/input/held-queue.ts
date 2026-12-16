import type { ActionButton, Block, Ulid } from '@scherff/sdk'
import type { HeldEntry } from '../store/held'
import { newUlid } from '../util/ulid'
import { markDelivered, say, sendInbound } from './common'
import type { InputDeps } from './common'
import { DEFAULT_PROVIDER } from '../providers'
import type { HubSession } from '../sessions/directory'

export type EditOutcome = 'edited' | 'gone' | 'unknown'

const normal = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

function clip(text: string, max: number): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export function similarPairs(entries: { text: string }[]): [number, number][] {
  const norm = entries.map((e) => normal(e.text))
  const pairs: [number, number][] = []
  for (let i = 0; i < norm.length; i++) {
    const current = norm[i] ?? ''
    const j = norm.findIndex((n, k) => k < i && (n === current || n.includes(current) || current.includes(n)))
    if (j >= 0) pairs.push([j + 1, i + 1])
  }
  return pairs
}

export class HeldQueue {
  private readonly kept = new Set<Ulid>()
  private readonly seen = new Set<Ulid>()

  private constructor(private readonly deps: InputDeps) {}

  static async load(deps: InputDeps): Promise<HeldQueue> {
    const queue = new HeldQueue(deps)
    for (const id of await deps.store.held.conversations()) queue.kept.add(id)
    return queue
  }

  async count(conversationId: Ulid): Promise<number> {
    return (await this.deps.store.held.entries(conversationId)).length
  }

  keep(conversationId: Ulid): void {
    this.kept.add(conversationId)
  }

  isKept(conversationId: Ulid): boolean {
    return this.kept.has(conversationId)
  }

  release(conversationId: Ulid): boolean {
    return this.kept.delete(conversationId)
  }

  async add(s: HubSession, text: string, messageId: Ulid | undefined): Promise<'added' | 'full'> {
    const conversationId = s.conversationId
    if (conversationId === undefined) return 'full'
    const { held } = this.deps.store
    const entries = await held.entries(conversationId)
    if (entries.length >= this.deps.queue.maxEntries) return 'full'
    await held.add({ id: newUlid(this.deps.clock.now()), conversationId, text, ...(messageId === undefined ? {} : { messageId }) })
    if (messageId !== undefined) this.seen.add(messageId)
    await this.paint(conversationId)
    return 'added'
  }

  async edit(conversationId: Ulid, messageId: Ulid, text: string): Promise<EditOutcome> {
    const { held } = this.deps.store
    const entry = (await held.entries(conversationId)).find((e) => e.messageId === messageId)
    if (entry === undefined) return this.seen.has(messageId) ? 'gone' : 'unknown'
    await held.setText(entry.id, text)
    await this.paint(conversationId)
    return 'edited'
  }

  async remove(conversationId: Ulid, entryId: Ulid): Promise<boolean> {
    const { held } = this.deps.store
    const entries = await held.entries(conversationId)
    if (!entries.some((e) => e.id === entryId)) return false
    await held.remove(entryId)
    if (entries.length === 1) await this.close(conversationId, [{ type: 'notice', code: 'held_cleared' }])
    else await this.paint(conversationId)
    return true
  }

  async stall(conversationId: Ulid): Promise<void> {
    const { held } = this.deps.store
    const state = await held.state(conversationId)
    if (state === undefined || (await this.count(conversationId)) === 0) return
    await held.setState({ ...state, stalled: true })
    await this.paint(conversationId)
  }

  async deliver(s: HubSession): Promise<boolean> {
    const conversationId = s.conversationId
    if (conversationId === undefined || !s.connected) return false
    const entries = await this.deps.store.held.entries(conversationId)
    if (entries.length === 0) return false
    if ((await sendInbound(this.deps, s, entries.map((e) => e.text).join('\n\n'))) !== undefined) return false
    await markDelivered(
      this.deps,
      entries.map((e) => e.messageId),
    )
    await this.close(conversationId, [{ type: 'notice', code: 'held_sent', params: { count: entries.length } }])
    return true
  }

  async transfer(fromId: Ulid, toId: Ulid): Promise<boolean> {
    const { held } = this.deps.store
    const entries = await held.entries(fromId)
    if (entries.length === 0) return false
    const room = Math.max(0, this.deps.queue.maxEntries - (await held.entries(toId)).length)
    const moved = entries.slice(0, room)
    const lost = entries.length - moved.length
    for (const e of moved) await held.add({ ...e, id: newUlid(this.deps.clock.now()), conversationId: toId })
    if (moved.length === 0) {
      await this.close(fromId, [{ type: 'notice', code: 'held_lost', params: { count: lost } }])
      return false
    }
    await this.close(fromId, [{ type: 'notice', code: 'held_moved', params: { count: moved.length } }])
    if (lost > 0) await say(this.deps, fromId, [{ type: 'notice', code: 'held_lost', params: { count: lost } }])
    await this.paint(toId)
    return true
  }

  async drop(conversationId: Ulid): Promise<void> {
    const count = await this.count(conversationId)
    this.kept.delete(conversationId)
    if (count > 0) await this.close(conversationId, [{ type: 'notice', code: 'held_lost', params: { count } }])
  }

  private async close(conversationId: Ulid, blocks: Block[]): Promise<void> {
    const { held } = this.deps.store
    const state = await held.state(conversationId)
    await held.clear(conversationId)
    this.kept.delete(conversationId)
    if (state?.messageId === undefined) await say(this.deps, conversationId, blocks)
    else await this.deps.records.updateMessage(state.messageId, { blocks, actions: [] })
  }

  private async paint(conversationId: Ulid): Promise<void> {
    const { held } = this.deps.store
    const entries = await held.entries(conversationId)
    const state = (await held.state(conversationId)) ?? { conversationId, stalled: false }
    const conversation = await this.deps.store.conversations.get(conversationId)
    const provider = conversation?.provider ?? DEFAULT_PROVIDER
    const block: Block = {
      type: 'held',
      entries: entries.map((e) => ({ id: e.id, text: clip(e.text, this.deps.queue.previewChars) })),
      stalled: state.stalled,
      provider: this.deps.directory.providers.providerLabel(conversation?.machineId ?? '', provider),
      similar: similarPairs(entries),
    }
    const actions = this.buttons(conversationId, entries)
    if (state.messageId === undefined) {
      const message = await say(this.deps, conversationId, [block], actions)
      await held.setState({ ...state, messageId: message.id })
      return
    }
    await this.deps.records.updateMessage(state.messageId, { blocks: [block], actions })
  }

  private buttons(conversationId: Ulid, entries: HeldEntry[]): ActionButton[][] {
    const { records } = this.deps
    const deletes = entries.map((e, i) =>
      records.button({ type: 'held.delete', conversationId, entryId: e.id }, { code: 'button_held_delete', params: { n: i + 1 } }),
    )
    return [deletes, [records.button({ type: 'held.sendNow', conversationId }, { code: 'button_held_send_now' })]]
  }
}
