export type QuotaStatus = 'waiting' | 'missing'

export interface QuotaWatch {
  status: (key: string) => QuotaStatus
  finish: () => void
  dispose: () => void
}

interface Entry {
  cancel: () => void
  missing: boolean
}

export function createQuotaWatch(deps: { schedule: (run: () => void, ms: number) => () => void; waitMs: () => number; expired: () => void }): QuotaWatch {
  const entries = new Map<string, Entry>()
  let seen = new Set<string>()
  const start = (key: string): Entry => {
    const entry: Entry = { cancel: () => undefined, missing: false }
    entry.cancel = deps.schedule(() => {
      entry.missing = true
      deps.expired()
    }, deps.waitMs())
    entries.set(key, entry)
    return entry
  }
  return {
    status(key) {
      seen.add(key)
      const entry = entries.get(key) ?? start(key)
      return entry.missing ? 'missing' : 'waiting'
    },
    finish() {
      for (const [key, entry] of entries) {
        if (seen.has(key)) continue
        entry.cancel()
        entries.delete(key)
      }
      seen = new Set()
    },
    dispose() {
      for (const entry of entries.values()) entry.cancel()
      entries.clear()
    },
  }
}
