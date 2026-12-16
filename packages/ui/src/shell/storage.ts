import { DRAFT_PREFIX, OUTBOX_KEY } from '@scherff/client'
import type { DraftStorage, OutboxStorage } from '@scherff/client'
import type { UiHost } from '../host'

export type Mirror = DraftStorage & OutboxStorage

export function webStorage(): Mirror | undefined {
  try {
    return typeof window !== 'undefined' && 'localStorage' in window ? window.localStorage : undefined
  } catch {
    return undefined
  }
}

export function needsMirror(host: UiHost): boolean {
  return host.platform !== 'web'
}

function ours(key: string): boolean {
  return key === OUTBOX_KEY || key.startsWith(DRAFT_PREFIX)
}

export async function loadMirror(host: UiHost): Promise<Mirror> {
  const cache = new Map<string, string>()
  try {
    for (const key of (await host.storage.keys()).filter(ours)) {
      const value = await host.storage.get(key)
      if (value !== null) cache.set(key, value)
    }
  } catch {
    cache.clear()
  }
  const quiet = (job: Promise<void>): void => {
    job.catch(() => undefined)
  }
  return {
    get length() {
      return cache.size
    },
    key: (index) => [...cache.keys()][index] ?? null,
    getItem: (key) => cache.get(key) ?? null,
    setItem(key, value) {
      cache.set(key, value)
      quiet(host.storage.set(key, value))
    },
    removeItem(key) {
      cache.delete(key)
      quiet(host.storage.remove(key))
    },
  }
}
