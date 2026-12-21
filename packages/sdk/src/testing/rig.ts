import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AdapterContext, AdapterKv, AdapterLogEntry } from '../adapter'
import { memoryRefs } from './memory-refs'

export interface Rig {
  ctx: AdapterContext
  logged: AdapterLogEntry[]
  store: Map<string, unknown>
  dataDir: string
}

const roots: string[] = []

export function cleanRigs(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
}

function memoryKv(store: Map<string, unknown>): AdapterKv {
  return {
    get: (key) => Promise.resolve(store.get(key)),
    put: (key, value) => {
      store.set(key, JSON.parse(JSON.stringify(value)) as unknown)
      return Promise.resolve()
    },
    delete: (key) => {
      store.delete(key)
      return Promise.resolve()
    },
    list: (prefix) => Promise.resolve([...store].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value }))),
  }
}

function noop(): void {
  return undefined
}

const unused = (): never => {
  throw new Error('not used')
}

export function rig(): Rig {
  const logged: AdapterLogEntry[] = []
  const root = mkdtempSync(join('/tmp', 'sh-'))
  roots.push(root)
  const dataDir = join(root, 'data')
  mkdirSync(dataDir, { mode: 0o700 })
  const store = new Map<string, unknown>()
  const ctx: AdapterContext = {
    locale: 'en',
    messageRetentionDays: 60,
    subscribe: () => noop,
    send: unused,
    conversations: unused,
    messages: unused,
    dashboard: unused,
    pastSessions: unused,
    refs: memoryRefs(),
    kv: memoryKv(store),
    dataDir,
    readState: unused,
    lastSeq: unused,
    files: { read: unused, poster: unused, put: unused },
    term: { open: unused, input: unused, close: unused },
    log: (entry) => logged.push(entry),
  }
  return { ctx, logged, store, dataDir }
}

export async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    if (error instanceof Error) return error
    throw new Error('rejected with a non-error', { cause: error })
  }
  throw new Error('expected a rejection')
}
