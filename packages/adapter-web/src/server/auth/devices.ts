import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { AdapterKv } from '@scherff/sdk'
import { z } from 'zod'
import { devicePlatformSchema } from '@scherff/client/schemas'
import type { DeviceRecord, PairRequest } from '@scherff/client/schemas'
import { writePrivate } from './files'
import { sha256 } from './one-time'
import { createSerial } from './serial'
import type { Serial } from './serial'
import { readGeneration } from './password'

const PREFIX = 'device:'
const GENERATION_FILE = 'device-generation'
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/
const TOUCH_AFTER_MS = 60_000
const DAY_MS = 24 * 60 * 60_000

const recordSchema = z.object({
  name: z.string(),
  platform: devicePlatformSchema,
  appVersion: z.string(),
  createdAt: z.number(),
  lastSeen: z.number(),
  generation: z.number(),
})

type DeviceChange = { type: 'paired' } | { type: 'revoked'; id?: string }

export interface DeviceStore {
  create(input: Omit<PairRequest, 'code'>): Promise<{ token: string; device: DeviceRecord }>
  verify(token: string): Promise<DeviceRecord | undefined>
  touch(device: DeviceRecord): Promise<boolean>
  list(): Promise<DeviceRecord[]>
  revoke(id: string): Promise<boolean>
  revokeAll(): Promise<void>
  onChange(listener: (change: DeviceChange) => void): () => void
}

export interface DeviceOptions {
  idleDays?: number | null
  now?: () => number
}

export function revokeAllDevices(dataDir: string): void {
  writePrivate(join(dataDir, GENERATION_FILE), String(readGeneration(dataDir, GENERATION_FILE) + 1))
}

interface Stored {
  record: DeviceRecord
  generation: number
}

async function load(kv: AdapterKv, id: string): Promise<Stored | undefined> {
  const parsed = recordSchema.safeParse(await kv.get(`${PREFIX}${id}`))
  if (!parsed.success) return undefined
  const { generation, ...rest } = parsed.data
  return { record: { id, ...rest }, generation }
}

interface Gate {
  serial: Serial
  generation: () => number
  live: (stored: Stored) => boolean
  read: (id: string) => Promise<DeviceRecord | undefined>
}

function createGate(kv: AdapterKv, dataDir: string, idleDays: number | null, now: () => number): Gate {
  const serial = createSerial()
  const generation = (): number => readGeneration(dataDir, GENERATION_FILE)
  const live = (stored: Stored): boolean => stored.generation === generation() && (idleDays === null || now() - stored.record.lastSeen <= idleDays * DAY_MS)

  async function read(id: string): Promise<DeviceRecord | undefined> {
    const stored = await load(kv, id)
    if (stored === undefined) return undefined
    if (live(stored)) return stored.record
    await serial(async () => {
      const again = await load(kv, id)
      if (again !== undefined && !live(again)) await kv.delete(`${PREFIX}${id}`)
    })
    return undefined
  }

  return { serial, generation, live, read }
}

async function listAll(kv: AdapterKv, read: Gate['read']): Promise<DeviceRecord[]> {
  const found: DeviceRecord[] = []
  for (const entry of await kv.list(PREFIX)) {
    const device = await read(entry.key.slice(PREFIX.length))
    if (device !== undefined) found.push(device)
  }
  return found.sort((a, b) => b.lastSeen - a.lastSeen)
}

export function createDevices(kv: AdapterKv, dataDir: string, options: DeviceOptions = {}): DeviceStore {
  const now = options.now ?? Date.now
  const { serial, generation, live, read } = createGate(kv, dataDir, options.idleDays === undefined ? 180 : options.idleDays, now)
  const listeners = new Set<(change: DeviceChange) => void>()
  const emit = (change: DeviceChange): void => {
    for (const listener of listeners) listener(change)
  }

  return {
    create(input) {
      return serial(async () => {
        const token = randomBytes(32).toString('base64url')
        const id = sha256(token)
        const time = now()
        await kv.put(`${PREFIX}${id}`, { ...input, createdAt: time, lastSeen: time, generation: generation() })
        emit({ type: 'paired' })
        return { token, device: { id, ...input, createdAt: time, lastSeen: time } }
      })
    },
    verify(token) {
      return TOKEN_SHAPE.test(token) ? read(sha256(token)) : Promise.resolve(undefined)
    },
    touch(device) {
      return serial(async () => {
        const stored = await load(kv, device.id)
        if (stored === undefined || !live(stored)) return false
        const time = now()
        if (time - stored.record.lastSeen < TOUCH_AFTER_MS) return true
        const { id, ...rest } = stored.record
        await kv.put(`${PREFIX}${id}`, { ...rest, lastSeen: time, generation: stored.generation })
        device.lastSeen = time
        return true
      })
    },
    list: () => listAll(kv, read),
    revoke(id) {
      return serial(async () => {
        if ((await kv.get(`${PREFIX}${id}`)) === undefined) return false
        await kv.delete(`${PREFIX}${id}`)
        emit({ type: 'revoked', id })
        return true
      })
    },
    revokeAll() {
      return serial(async () => {
        for (const entry of await kv.list(PREFIX)) await kv.delete(entry.key)
        emit({ type: 'revoked' })
      })
    },
    onChange(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
