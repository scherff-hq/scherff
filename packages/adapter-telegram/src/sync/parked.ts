import type { AdapterContext, AdapterKv, Message, Ulid } from '@scherff/sdk'
import { z } from 'zod'

const PREFIX = 'parked:'
const PAGE = 200

const entrySchema = z.object({ conversationId: z.string().min(1) })

export interface ParkedEntry {
  id: Ulid
  conversationId: Ulid
}

export function parkMessage(kv: AdapterKv, message: Message): Promise<void> {
  return kv.put(`${PREFIX}${message.id}`, { conversationId: message.conversationId })
}

export function unparkMessage(kv: AdapterKv, id: string): Promise<void> {
  return kv.delete(`${PREFIX}${id}`)
}

export async function parkedEntries(kv: AdapterKv): Promise<ParkedEntry[]> {
  const found: ParkedEntry[] = []
  for (const entry of await kv.list(PREFIX)) {
    const parsed = entrySchema.safeParse(entry.value)
    const id = entry.key.slice(PREFIX.length)
    if (parsed.success) found.push({ id, conversationId: parsed.data.conversationId })
    else await kv.delete(entry.key)
  }
  return found
}

export async function findMessage(ctx: AdapterContext, conversationId: Ulid, id: Ulid): Promise<Message | undefined> {
  let beforeId: Ulid | undefined
  for (;;) {
    const page = await ctx.messages(conversationId, { limit: PAGE, ...(beforeId === undefined ? {} : { beforeId }) })
    const hit = page.find((message) => message.id === id)
    if (hit !== undefined) return hit
    const oldest = page[0]
    if (oldest === undefined || oldest.id < id) return undefined
    beforeId = oldest.id
  }
}
