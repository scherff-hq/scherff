import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'

export interface Machine {
  id: string
  name: string
}

export interface IssuedMachine {
  id: string
  token: string
}

export interface MachineRegistry {
  add(name: string): Promise<IssuedMachine>
  list(): Promise<Machine[]>
  revoke(id: string): Promise<boolean>
  verify(token: string): Promise<Machine | undefined>
}

export interface MachineRegistryOptions {
  store: Store
  clock: Clock
}

const TOKEN_BYTES = 32

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug === '' ? 'machine' : slug
}

export function createMachineRegistry(options: MachineRegistryOptions): MachineRegistry {
  const { machines, alarms, toolkitTokens } = options.store
  return {
    async add(name) {
      const clean = name.trim()
      if (clean === '') throw new Error('machine name required')
      const token = randomBytes(TOKEN_BYTES).toString('base64url')
      const tokenHash = hashToken(token)
      const rows = await machines.list()
      const existing = rows.find((m) => m.name === clean)
      if (existing) {
        await machines.rotate(existing.id, tokenHash)
        return { id: existing.id, token }
      }
      const base = slugify(clean)
      let id = base
      for (let i = 2; rows.some((m) => m.id === id); i++) id = `${base}-${String(i)}`
      await machines.insert({ id, name: clean, tokenHash, createdAt: options.clock.now() })
      return { id, token }
    },
    async list() {
      return (await machines.list()).map((m) => ({ id: m.id, name: m.name }))
    },
    async revoke(id) {
      await alarms.cancelForMachine(id, options.clock.now())
      await toolkitTokens.remove(id)
      return machines.remove(id)
    },
    async verify(token) {
      if (token === '') return undefined
      const presented = Buffer.from(hashToken(token), 'hex')
      let found: Machine | undefined
      for (const m of await machines.list()) {
        const stored = Buffer.from(m.tokenHash, 'hex')
        if (stored.length === presented.length && timingSafeEqual(stored, presented) && found === undefined) found = { id: m.id, name: m.name }
      }
      return found
    },
  }
}
