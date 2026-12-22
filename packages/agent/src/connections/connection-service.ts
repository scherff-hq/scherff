import { existsSync, lstatSync, rmSync } from 'node:fs'
import type { AccountApi, HubConnection } from '@scherff/protocol'
import { accountDir, provisionAccountDir, readApiKey, updateAccounts, writeApiKey } from '../accounts/accounts'
import { loadAgentConfig, type AccountEntry } from '../config/agent-config'
import type { ModelMonitor } from './model-monitor'

export interface ConnectionSyncInput {
  connections: HubConnection[]
  credential: string
}

export interface ConnectionServiceDeps {
  scherffHome: string
  home: string
  hubUrl: string
  models: Pick<ModelMonitor, 'get' | 'refresh'>
  inUse(accountId: string): boolean
  settled(): boolean
  onChanged(): void
  onError(e: unknown): void
}

function modelBase(hubUrl: string): string {
  return `${hubUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '')}/model`
}

const isHub = (entry: AccountEntry): boolean => entry.api?.hub !== undefined

export class ConnectionService {
  private wanted = new Set<string>()
  private readonly deferred = new Set<string>()

  constructor(private readonly deps: ConnectionServiceDeps) {}

  apiOf(accountId: string): AccountApi | undefined {
    return this.deps.models.get(accountId)
  }

  refreshModels(): Promise<void> {
    return this.deps.models.refresh(false, true)
  }

  sync(input: ConnectionSyncInput): void {
    const base = modelBase(this.deps.hubUrl)
    const list = input.connections
    this.wanted = new Set(list.map((c) => c.id))
    this.guarded(() => {
      let changed = false
      for (const connection of list) changed = this.ensure(connection, base, input.credential) || changed
      changed = this.removeGone() || changed
      if (changed) this.changed()
    })
  }

  sweep(): void {
    if (this.deferred.size === 0) return
    this.guarded(() => {
      if (this.removeGone()) this.changed()
    })
  }

  private guarded(run: () => void): void {
    try {
      run()
    } catch (e) {
      this.deps.onError(new Error(`connection sync failed: ${e instanceof Error ? e.constructor.name : 'unknown error'}`))
    }
  }

  private changed(): void {
    this.deps.models.refresh(true).catch((e: unknown) => {
      this.deps.onError(e)
    })
    try {
      this.deps.onChanged()
    } catch (e) {
      this.deps.onError(e)
    }
  }

  private entries(): AccountEntry[] {
    return loadAgentConfig(this.deps.scherffHome).accounts
  }

  private ensure(connection: HubConnection, base: string, credential: string): boolean {
    const { scherffHome, home } = this.deps
    const existing = this.entries().find((entry) => entry.id === connection.id)
    if (existing !== undefined && !isHub(existing)) {
      this.deps.onError(new Error(`connection ${connection.id} was skipped: the id belongs to another account`))
      return false
    }
    this.deferred.delete(connection.id)
    const { kind, context } = connection
    const wanted: AccountEntry = { id: connection.id, label: connection.label, api: { kind, hub: { base }, ...(context === undefined ? {} : { context }) } }
    const dir = accountDir(connection.id, scherffHome)
    const fresh = !existsSync(dir)
    try {
      let changed = false
      if (existing === undefined || fresh) provisionAccountDir(connection.id, { home, scherffHome })
      if (readApiKey(dir) !== credential) {
        writeApiKey(dir, credential)
        changed = true
      }
      if (JSON.stringify(existing) !== JSON.stringify(wanted)) {
        updateAccounts(scherffHome, (list) => (existing === undefined ? [...list, wanted] : list.map((entry) => (entry.id === connection.id ? wanted : entry))))
        changed = true
      }
      return changed
    } catch (e) {
      if (existing === undefined && fresh) rmSync(dir, { recursive: true, force: true })
      this.deps.onError(new Error(`connection ${connection.id} could not be set up: ${e instanceof Error ? e.constructor.name : 'unknown error'}`))
      return false
    }
  }

  private removeGone(): boolean {
    let changed = false
    for (const entry of this.entries()) {
      if (!isHub(entry) || this.wanted.has(entry.id)) continue
      if (!this.deps.settled() || this.deps.inUse(entry.id)) {
        this.deferred.add(entry.id)
        continue
      }
      changed = this.remove(entry.id) || changed
    }
    return changed
  }

  private remove(id: string): boolean {
    const { scherffHome } = this.deps
    const dir = accountDir(id, scherffHome)
    try {
      const stat = lstatSync(dir, { throwIfNoEntry: false })
      if (stat !== undefined && (stat.isSymbolicLink() || !stat.isDirectory())) {
        this.deps.onError(new Error(`connection ${id} was not removed: its folder is not the one the agent made`))
        return false
      }
      updateAccounts(scherffHome, (list) => list.filter((entry) => !(entry.id === id && isHub(entry))))
      if (stat !== undefined) rmSync(dir, { recursive: true, force: true })
      this.deferred.delete(id)
      return true
    } catch (e) {
      this.deps.onError(new Error(`connection ${id} could not be removed: ${e instanceof Error ? e.constructor.name : 'unknown error'}`))
      return false
    }
  }
}
