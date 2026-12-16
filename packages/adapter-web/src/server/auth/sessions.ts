import { randomBytes } from 'node:crypto'
import type { AdapterKv } from '@scherff/sdk'
import { z } from 'zod'
import { SESSION_MAX_AGE_S } from './cookies'
import { sha256 } from './one-time'
import { readGeneration } from './password'
import { createSerial } from './serial'

const PREFIX = 'session:'
const COOKIE_SHAPE = /^[A-Za-z0-9_-]{43}$/
const TOUCH_AFTER_MS = 60_000

const recordSchema = z.object({ createdAt: z.number(), lastSeen: z.number(), generation: z.number() })

export interface WebSession {
  id: string
  createdAt: number
  lastSeen: number
}

export interface WebSessions {
  create(): Promise<string>
  verify(cookie: string): Promise<WebSession | undefined>
  touch(session: WebSession): Promise<boolean>
  alive(session: WebSession): Promise<boolean>
  revoke(session: WebSession): Promise<void>
  revokeAll(): Promise<void>
  onRevoked(listener: () => void): () => void
}

export function createSessions(kv: AdapterKv, dataDir: string, now: () => number = Date.now): WebSessions {
  const listeners = new Set<() => void>()
  const serial = createSerial()

  async function load(id: string): Promise<z.infer<typeof recordSchema> | undefined> {
    const parsed = recordSchema.safeParse(await kv.get(`${PREFIX}${id}`))
    if (!parsed.success) return undefined
    const stale = parsed.data.generation !== readGeneration(dataDir) || now() - parsed.data.lastSeen > SESSION_MAX_AGE_S * 1000
    return stale ? undefined : parsed.data
  }

  return {
    create() {
      return serial(async () => {
        const cookie = randomBytes(32).toString('base64url')
        const time = now()
        await kv.put(`${PREFIX}${sha256(cookie)}`, { createdAt: time, lastSeen: time, generation: readGeneration(dataDir) })
        return cookie
      })
    },
    async verify(cookie) {
      if (!COOKIE_SHAPE.test(cookie)) return undefined
      const id = sha256(cookie)
      const record = await load(id)
      if (record !== undefined) return { id, createdAt: record.createdAt, lastSeen: record.lastSeen }
      if ((await kv.get(`${PREFIX}${id}`)) !== undefined) {
        await serial(async () => {
          if ((await load(id)) === undefined) await kv.delete(`${PREFIX}${id}`)
        })
      }
      return undefined
    },
    async touch(session) {
      if (now() - session.lastSeen < TOUCH_AFTER_MS) return false
      return serial(async () => {
        const record = await load(session.id)
        if (record === undefined) return false
        const time = now()
        await kv.put(`${PREFIX}${session.id}`, { ...record, lastSeen: time })
        session.lastSeen = time
        return true
      })
    },
    alive: (session) => serial(async () => (await load(session.id)) !== undefined),
    revoke: (session) => serial(() => kv.delete(`${PREFIX}${session.id}`)),
    revokeAll() {
      return serial(async () => {
        for (const entry of await kv.list(PREFIX)) await kv.delete(entry.key)
        for (const listener of listeners) listener()
      })
    },
    onRevoked(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
