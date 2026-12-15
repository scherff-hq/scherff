import type { AdapterKv } from '@scherff/sdk'
import type { Placement } from '@scherff/client/schemas'
import { placementSchema } from '@scherff/client/schemas'

const PREFIX = 'placement:'

const recordSchema = placementSchema.pick({ folderId: true, order: true })

export interface Placements {
  place(conversationId: string, folderId: string, order: number): Promise<void>
  clear(conversationId: string): Promise<void>
  all(): Promise<Placement[]>
  top(folderId: string): Promise<number>
  move(fromFolderId: string, toFolderId: string | null): Promise<void>
}

export function createPlacements(kv: AdapterKv): Placements {
  async function all(): Promise<Placement[]> {
    const found: Placement[] = []
    for (const entry of await kv.list(PREFIX)) {
      const parsed = recordSchema.safeParse(entry.value)
      if (parsed.success) found.push({ conversationId: entry.key.slice(PREFIX.length), ...parsed.data })
    }
    return found.sort((a, b) => a.order - b.order || a.conversationId.localeCompare(b.conversationId))
  }

  return {
    all,
    async place(conversationId, folderId, order) {
      await kv.put(`${PREFIX}${conversationId}`, { folderId, order })
    },
    async clear(conversationId) {
      await kv.delete(`${PREFIX}${conversationId}`)
    },
    async top(folderId) {
      const orders = (await all()).filter((p) => p.folderId === folderId).map((p) => p.order)
      return orders.length === 0 ? 0 : Math.min(...orders) - 1
    },
    async move(fromFolderId, toFolderId) {
      for (const placement of await all()) {
        if (placement.folderId !== fromFolderId) continue
        if (toFolderId === null) await kv.delete(`${PREFIX}${placement.conversationId}`)
        else await kv.put(`${PREFIX}${placement.conversationId}`, { folderId: toFolderId, order: placement.order })
      }
    },
  }
}
