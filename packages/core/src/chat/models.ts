import type { ConnectionModel } from '@scherff/protocol'
import type { ChatPanel } from '@scherff/sdk'
import { KEY_HEADER, loadConnections } from '../connections/connection-store'
import type { StoredConnection } from '../connections/connection-store'
import { chatFailure } from './deps'
import type { ChatDeps } from './deps'
import { listModels } from './list-models'
import type { Listed } from './list-models'

const FRESH_MS = 6 * 60 * 60 * 1000
const RETRY_MS = 2 * 60 * 1000
const DEFAULT_CONTEXT = 128_000

interface Entry {
  signature: string
  due: number
  models: ConnectionModel[]
  error?: string
}

const signatureOf = (c: StoredConnection): string => JSON.stringify([c.kind, c.baseUrl, c.context])

export class ModelCatalog {
  private readonly entries = new Map<string, Entry>()
  private readonly stopped = new AbortController()
  private queue: Promise<void> = Promise.resolve()
  private timer: unknown

  constructor(private readonly deps: ChatDeps) {}

  refresh(): void {
    this.queue = this.queue.then(() => this.run()).catch(chatFailure(this.deps))
  }

  async stop(): Promise<void> {
    this.stopped.abort()
    this.deps.clock.clearTimeout(this.timer)
    await this.queue
  }

  limits(connection: StoredConnection, model: string): { context: number; output?: number | undefined } {
    const found = this.entries.get(connection.id)?.models.find((m) => m.id === model)
    return { context: found?.context ?? connection.context ?? DEFAULT_CONTEXT, output: found?.output }
  }

  async panel(): Promise<ChatPanel['connections']> {
    const list = (await loadConnections(this.deps.store.settings)) ?? []
    return list.map(({ id, label, kind }) => {
      const entry = this.entries.get(id)
      const models = (entry?.models ?? []).map(({ id: model, label: name, context }) => ({
        id: model,
        label: name,
        ...(context === undefined ? {} : { context }),
      }))
      return { id, label, kind, models, ...(entry?.error === undefined ? {} : { error: entry.error }) }
    })
  }

  private async run(): Promise<void> {
    if (this.stopped.signal.aborted) return
    const list = await loadConnections(this.deps.store.settings)
    if (list === undefined) return
    for (const id of this.entries.keys()) if (!list.some((c) => c.id === id)) this.entries.delete(id)
    const now = this.deps.clock.now()
    const due = list.filter((c) => {
      const entry = this.entries.get(c.id)
      return entry?.signature !== signatureOf(c) || now >= entry.due
    })
    await Promise.all(due.map((c) => this.list(c)))
    this.arm()
    this.deps.dashboard.schedule()
  }

  private async list(connection: StoredConnection): Promise<void> {
    const listed = await this.ask(connection)
    const previous = this.entries.get(connection.id)?.models ?? []
    const result = 'models' in listed ? { models: listed.models } : { models: previous, error: listed.error }
    const due = this.deps.clock.now() + ('error' in listed ? RETRY_MS : FRESH_MS)
    this.entries.set(connection.id, { signature: signatureOf(connection), due, ...result })
  }

  private async ask(connection: StoredConnection): Promise<Listed> {
    const { secrets, fetch: send = fetch, upstream } = this.deps
    try {
      const key = (await secrets.get(connection.id)).headers[KEY_HEADER]
      return await listModels(connection, { key, send, upstream, signal: this.stopped.signal })
    } catch (e) {
      chatFailure(this.deps)(e)
      return { error: 'connection_unreachable' }
    }
  }

  private arm(): void {
    const { clock } = this.deps
    clock.clearTimeout(this.timer)
    if (this.stopped.signal.aborted || this.entries.size === 0) return
    const next = Math.min(...[...this.entries.values()].map((entry) => entry.due))
    this.timer = clock.setTimeout(
      () => {
        this.refresh()
      },
      Math.max(0, next - clock.now()),
    )
  }
}
