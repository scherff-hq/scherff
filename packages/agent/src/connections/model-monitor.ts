import type { AccountApi, ConnectionModel } from '@scherff/protocol'
import { readApiKey, type Account } from '../accounts/accounts'
import { AgentFailure } from '../util/failure'
import { realClock, type Clock } from '../util/clock'
import { listAnthropicModels } from './anthropic'

export const MODELS_TTL_MS = 21_600_000
export const MODELS_FAIL_TTL_MS = 300_000

interface Entry {
  api: AccountApi
  until: number
}

export interface ModelMonitorDeps {
  accounts(): Account[]
  fetch: typeof fetch
  clock?: Clock
  onChange?(): void
  onError?(e: unknown): void
}

interface Connection {
  id: string
  dir: string
  kind: string
  hub: string | undefined
}

const sameApi = (a: AccountApi, b: AccountApi): boolean => a.error === b.error && JSON.stringify(a.models) === JSON.stringify(b.models)

export class ModelMonitor {
  private readonly clock: Clock
  private readonly entries = new Map<string, Entry>()
  private running: Promise<void> | undefined

  constructor(private readonly deps: ModelMonitorDeps) {
    this.clock = deps.clock ?? realClock
  }

  get(id: string): AccountApi {
    const entry = this.entries.get(id)
    if (entry !== undefined) return entry.api
    const found = this.connections().find((c) => c.id === id)
    return { kind: found?.kind ?? '', models: [], ...(found?.hub === undefined ? {} : { hub: true as const }) }
  }

  seed(id: string, models: ConnectionModel[]): void {
    const kind = this.connections().find((c) => c.id === id)?.kind
    if (kind === undefined) return
    this.entries.set(id, { api: { kind, models }, until: this.clock.now() + MODELS_TTL_MS })
  }

  refresh(force = false): Promise<void> {
    if (this.running === undefined) return this.track(this.run(force))
    return force ? this.track(this.running.then(() => this.run(false))) : this.running
  }

  private track(work: Promise<void>): Promise<void> {
    const tracked = work.finally(() => {
      if (this.running === tracked) this.running = undefined
    })
    this.running = tracked
    return tracked
  }

  private connections(): Connection[] {
    return this.deps
      .accounts()
      .flatMap((a) =>
        a.api === undefined || a.dir === undefined
          ? []
          : [{ id: a.id, dir: a.dir, kind: a.api.kind, hub: a.api.hub === undefined ? undefined : `${a.api.hub.base}/${a.id}` }],
      )
  }

  private async run(force: boolean): Promise<void> {
    const present = this.connections()
    const ids = new Set(present.map((c) => c.id))
    for (const id of [...this.entries.keys()]) if (!ids.has(id)) this.entries.delete(id)
    const now = this.clock.now()
    const due = present.filter((c) => force || (this.entries.get(c.id)?.until ?? 0) <= now)
    const changed = await Promise.all(due.map((c) => this.refreshOne(c)))
    if (!changed.includes(true)) return
    try {
      this.deps.onChange?.()
    } catch (e) {
      this.deps.onError?.(e)
    }
  }

  private async refreshOne(connection: Connection): Promise<boolean> {
    const previous = this.entries.get(connection.id)
    let models = previous?.api.models ?? []
    let error: string | undefined
    try {
      const key = readApiKey(connection.dir)
      if (key === undefined) throw new AgentFailure('connection_key_rejected')
      models = await listAnthropicModels(key, { fetch: this.deps.fetch, ...(connection.hub === undefined ? {} : { baseUrl: connection.hub }) })
    } catch (e) {
      error = e instanceof AgentFailure ? e.code : 'connection_unreachable'
      if (!(e instanceof AgentFailure)) this.deps.onError?.(e)
    }
    if (!this.connections().some((c) => c.id === connection.id)) {
      this.entries.delete(connection.id)
      return false
    }
    const api: AccountApi = {
      kind: connection.kind,
      models,
      ...(connection.hub === undefined ? {} : { hub: true as const }),
      ...(error === undefined ? {} : { error }),
    }
    this.entries.set(connection.id, { api, until: this.clock.now() + (error === undefined ? MODELS_TTL_MS : MODELS_FAIL_TTL_MS) })
    return previous === undefined ? true : !sameApi(previous.api, api)
  }
}
