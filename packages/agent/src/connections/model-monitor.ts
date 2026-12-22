import type { AccountApi, ConnectionModel } from '@scherff/protocol'
import { readApiKey, type Account } from '../accounts/accounts'
import { AgentFailure } from '../util/failure'
import { realClock, type Clock } from '../util/clock'
import { listAnthropicModels } from './anthropic'
import { listGeminiModels } from './gemini'
import { listOpenAiModels } from './openai'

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
  context: number | undefined
}

const sameApi = (a: AccountApi, b: AccountApi): boolean => a.error === b.error && JSON.stringify(a.models) === JSON.stringify(b.models)

export class ModelMonitor {
  private readonly clock: Clock
  private readonly entries = new Map<string, Entry>()
  private running: Promise<void> | undefined
  private queuedRetry: Promise<void> | undefined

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

  refresh(force = false, retryFailed = false): Promise<void> {
    if (this.running === undefined) return this.track(this.run(force, retryFailed))
    if (!retryFailed) return force ? this.track(this.running.then(() => this.run(false, false))) : this.running
    this.queuedRetry ??= this.track(
      this.running
        .finally(() => {
          this.queuedRetry = undefined
        })
        .then(() => this.run(false, true)),
    )
    return this.queuedRetry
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
          : [{ id: a.id, dir: a.dir, kind: a.api.kind, hub: a.api.hub === undefined ? undefined : `${a.api.hub.base}/${a.id}`, context: a.api.context }],
      )
  }

  private async run(force: boolean, retryFailed: boolean): Promise<void> {
    const present = this.connections()
    const ids = new Set(present.map((c) => c.id))
    for (const id of [...this.entries.keys()]) if (!ids.has(id)) this.entries.delete(id)
    const now = this.clock.now()
    const due = present.filter((c) => {
      const entry = this.entries.get(c.id)
      return force || (entry?.until ?? 0) <= now || (retryFailed && (entry?.api.error !== undefined || entry?.api.models.length === 0))
    })
    const changed = await Promise.all(due.map((c) => this.refreshOne(c)))
    if (!changed.includes(true)) return
    try {
      this.deps.onChange?.()
    } catch (e) {
      this.deps.onError?.(e)
    }
  }

  private list(connection: Connection): Promise<ConnectionModel[]> {
    const { fetch } = this.deps
    const key = readApiKey(connection.dir)
    if (key === undefined) throw new AgentFailure('connection_key_rejected')
    if (connection.kind === 'anthropic') return listAnthropicModels(key, { fetch, ...(connection.hub === undefined ? {} : { baseUrl: connection.hub }) })
    if (connection.hub === undefined) throw new AgentFailure('connection_unreachable')
    const deps = { fetch, baseUrl: connection.hub }
    return connection.kind === 'gemini' ? listGeminiModels(key, deps) : listOpenAiModels(key, deps, connection.context)
  }

  private async refreshOne(connection: Connection): Promise<boolean> {
    const previous = this.entries.get(connection.id)
    let models = previous?.api.models ?? []
    let error: string | undefined
    try {
      models = await this.list(connection)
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
