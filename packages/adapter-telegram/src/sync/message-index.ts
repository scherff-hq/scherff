import type { AdapterContext, AdapterKv, Ulid } from '@scherff/sdk'
import { z } from 'zod'

const PREFIX = 'tg:'
const DAY_MS = 24 * 60 * 60 * 1000

const entrySchema = z.object({ messageId: z.string().min(1), screen: z.boolean(), at: z.number() })

export interface TelegramMessage {
  messageId: Ulid
  screen: boolean
}

export async function indexMessage(kv: AdapterKv, messageId: Ulid, ids: number[], screen: boolean, now: number): Promise<void> {
  for (const id of ids) await kv.put(`${PREFIX}${String(id)}`, { messageId, screen, at: now })
}

export async function unindexMessage(kv: AdapterKv, ids: number[]): Promise<void> {
  for (const id of ids) await kv.delete(`${PREFIX}${String(id)}`)
}

export async function pruneIndex(kv: AdapterKv, retentionDays: number | null, now: number): Promise<void> {
  if (retentionDays === null) return
  const cutoff = now - retentionDays * DAY_MS
  for (const entry of await kv.list(PREFIX)) {
    const parsed = entrySchema.safeParse(entry.value)
    if (!parsed.success || parsed.data.at < cutoff) await kv.delete(entry.key)
  }
}

export async function coreOfTelegram(ctx: AdapterContext, id: number): Promise<TelegramMessage | undefined> {
  const indexed = entrySchema.safeParse(await ctx.kv.get(`${PREFIX}${String(id)}`))
  if (indexed.success) return indexed.data
  const own = await ctx.refs.core('message', String(id))
  return own === undefined ? undefined : { messageId: own, screen: false }
}
