import type { Outgoing, OutboxRetry, OutboxStore } from './outbox'

export const OUTBOX_KEY = 'scherff.outbox'
export const OUTBOX_RETRY_WITHIN_MS = 600_000
export const OUTBOX_RETRY_EVERY_MS = 10_000

export interface OutboxStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export function outboxRetry(schedule: OutboxRetry['schedule']): OutboxRetry {
  return { withinMs: OUTBOX_RETRY_WITHIN_MS, everyMs: OUTBOX_RETRY_EVERY_MS, schedule }
}

function isOutgoing(value: unknown): value is Outgoing {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.key === 'number' &&
    typeof item.clientKey === 'string' &&
    typeof item.conversationId === 'string' &&
    typeof item.text === 'string' &&
    (item.replyTo === undefined || typeof item.replyTo === 'string') &&
    typeof item.after === 'string' &&
    typeof item.createdAt === 'number'
  )
}

export function createOutboxStore(storage: OutboxStorage): OutboxStore {
  return {
    load() {
      try {
        const stored: unknown = JSON.parse(storage.getItem(OUTBOX_KEY) ?? '[]')
        return Array.isArray(stored) ? stored.filter(isOutgoing) : []
      } catch {
        return []
      }
    },
    save(items) {
      try {
        if (items.length === 0) storage.removeItem(OUTBOX_KEY)
        else storage.setItem(OUTBOX_KEY, JSON.stringify(items))
      } catch {
        return
      }
    },
  }
}
