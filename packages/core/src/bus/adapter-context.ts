import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AdapterContext, AdapterTerm, DashboardState, Intent, IntentResult, Locale } from '@scherff/sdk'
import type { PastSession } from '@scherff/protocol'
import type { Store } from '../store/store'
import type { EventBus } from './event-bus'
import { mimeOf } from '../input/files-in'

export interface AdapterBackend {
  send(intent: Intent, adapterId: string): Promise<IntentResult>
  dashboard(): Promise<DashboardState>
  pastSessions(machineId: string, cwd: string, limit?: number, provider?: string): Promise<PastSession[]>
  term: AdapterTerm
}

export interface AdapterContextOptions {
  adapter: { id: string }
  store: Store
  bus: EventBus
  locale: Locale
  messageRetentionDays: number | null
  home: string
  backend: AdapterBackend
  log: (e: unknown) => void
}

export interface ScopedContext {
  ctx: AdapterContext
  release(): void
}

const ADAPTER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

function ensureDataDir(home: string, adapterId: string): string {
  if (!ADAPTER_ID.test(adapterId)) throw new Error(`adapter id ${adapterId} is not a valid folder name`)
  const parent = join(home, 'adapters')
  const dir = join(parent, adapterId)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(parent, 0o700)
  chmodSync(dir, 0o700)
  return dir
}

export function createAdapterContext(options: AdapterContextOptions): ScopedContext {
  const { adapter, store, bus, backend, log } = options
  const dataDir = ensureDataDir(options.home, adapter.id)
  const unsubscribers = new Set<() => void>()
  const ctx: AdapterContext = {
    locale: options.locale,
    messageRetentionDays: options.messageRetentionDays,
    subscribe(since, handler) {
      const stop = bus.subscribe(since, async (event) => {
        try {
          await handler(event)
        } catch (e) {
          log(e)
        }
      })
      unsubscribers.add(stop)
      return () => {
        stop()
        unsubscribers.delete(stop)
      }
    },
    send: (intent) => backend.send(intent, adapter.id),
    conversations: () => store.conversations.list(),
    messages: (conversationId, page) => store.messages.page(conversationId, page),
    dashboard: () => backend.dashboard(),
    pastSessions: (machineId, cwd, limit, provider) => backend.pastSessions(machineId, cwd, limit, provider),
    refs: store.refs(adapter.id),
    kv: store.kv(adapter.id),
    dataDir,
    readState: () => store.readState(),
    lastSeq: () => store.events.last(),
    files: {
      read: (fileId) => store.files.read(fileId),
      poster: (fileId) => store.files.poster(fileId),
      put: (bytes, name) => store.files.put(bytes, name, mimeOf(name)),
    },
    term: backend.term,
    log: (entry) => {
      log(entry)
    },
  }
  return {
    ctx,
    release() {
      for (const stop of unsubscribers) stop()
      unsubscribers.clear()
    },
  }
}
