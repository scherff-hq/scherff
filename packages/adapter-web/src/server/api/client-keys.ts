import type { IntentResult } from '@scherff/sdk'

const TTL_MS = 10 * 60_000
const MAX_KEYS = 500

export interface ClientKeys {
  run(sessionId: string, key: string, send: () => Promise<IntentResult>): Promise<IntentResult>
}

interface Entry {
  at: number
  result: Promise<IntentResult>
}

export function createClientKeys(now: () => number = Date.now): ClientKeys {
  const entries = new Map<string, Entry>()

  function prune(time: number): void {
    for (const [name, entry] of entries) {
      if (entries.size < MAX_KEYS && time - entry.at <= TTL_MS) return
      entries.delete(name)
    }
  }

  return {
    run(sessionId, key, send) {
      const time = now()
      prune(time)
      const name = `${sessionId}\n${key}`
      const known = entries.get(name)
      if (known !== undefined && time - known.at <= TTL_MS) return known.result
      const result = send()
      const entry = { at: time, result }
      entries.set(name, entry)
      const forget = (): void => {
        if (entries.get(name) === entry) entries.delete(name)
      }
      result.then((answer) => {
        if (!answer.ok) forget()
      }, forget)
      return result
    },
  }
}
