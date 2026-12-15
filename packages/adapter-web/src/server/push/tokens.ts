import type { AdapterKv } from '@scherff/sdk'
import { z } from 'zod'

const PREFIX = 'push:'

const entrySchema = z.object({ token: z.string(), updatedAt: z.number() })

export interface PushTarget {
  deviceId: string
  token: string
  updatedAt: number
}

export interface PushTokens {
  register(deviceId: string, token: string): Promise<void>
  unregister(deviceId: string): Promise<void>
  removeToken(token: string): Promise<void>
  clear(): Promise<void>
  list(): Promise<PushTarget[]>
}

export function createPushTokens(kv: AdapterKv, now: () => number = Date.now): PushTokens {
  async function list(): Promise<PushTarget[]> {
    const found: PushTarget[] = []
    for (const entry of await kv.list(PREFIX)) {
      const parsed = entrySchema.safeParse(entry.value)
      if (parsed.success) found.push({ deviceId: entry.key.slice(PREFIX.length), ...parsed.data })
    }
    return found.sort((a, b) => a.deviceId.localeCompare(b.deviceId))
  }

  async function removeToken(token: string): Promise<void> {
    for (const target of await list()) if (target.token === token) await kv.delete(`${PREFIX}${target.deviceId}`)
  }

  return {
    async register(deviceId, token) {
      await removeToken(token)
      await kv.put(`${PREFIX}${deviceId}`, { token, updatedAt: now() })
    },
    unregister: (deviceId) => kv.delete(`${PREFIX}${deviceId}`),
    removeToken,
    async clear() {
      for (const target of await list()) await kv.delete(`${PREFIX}${target.deviceId}`)
    },
    list,
  }
}
