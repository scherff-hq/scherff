import { randomBytes } from 'node:crypto'
import { HUB_CONNECTIONS_MAX } from '@scherff/protocol'
import type { HubConnection } from '@scherff/protocol'
import type { ConnectionPanel } from '@scherff/sdk'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers, Refusal } from '../input/common'
import { KEY_HEADER, loadConnections, saveConnections } from '../connections/connection-store'
import type { StoredConnection } from '../connections/connection-store'
import type { ToolkitSecrets } from '../toolkit/secrets'
import { DEFAULT_PROVIDER } from '../providers'
import { isRefusal, target } from './common'
import type { ControlDeps } from './common'

const DEFAULT_UPSTREAM = 'https://api.anthropic.com'
const CHECK_TIMEOUT_MS = 15_000
const ID_BYTES = 4
const MIN_OK = 200
const MAX_OK = 299
const REJECTED = new Set([401, 403])

export interface ConnectionOptions {
  secrets: ToolkitSecrets
  fetch?: typeof fetch
  upstream?: string
}

type Check = 'ok' | 'connection_key_rejected' | 'connection_unreachable'

export class ConnectionHub {
  readonly secrets: ToolkitSecrets
  private readonly send: typeof fetch
  private readonly base: string
  private queue: Promise<unknown> = Promise.resolve()
  private changed: () => void = () => undefined

  constructor(
    private readonly deps: ControlDeps,
    options: ConnectionOptions,
  ) {
    this.secrets = options.secrets
    this.send = options.fetch ?? fetch
    this.base = (options.upstream ?? DEFAULT_UPSTREAM).replace(/\/$/, '')
  }

  onChange(listener: () => void): void {
    this.changed = listener
  }

  async panel(): Promise<ConnectionPanel[] | undefined> {
    return (await loadConnections(this.deps.store.settings))?.map(({ id, kind, label, off }) => ({ id, kind, label, off }))
  }

  async forMachine(machineId: string): Promise<HubConnection[] | undefined> {
    const list = await loadConnections(this.deps.store.settings)
    if (list === undefined) this.deps.log('connections')(new Error('the stored connection list cannot be read; machines keep what they have'))
    return list?.filter((c) => !c.off.includes(machineId)).map(({ id, kind, label }) => ({ id, kind, label }))
  }

  actions(): ActionHandlers {
    return {
      'connection.save': async ({ kind, label, key }) => {
        const early = await this.precheck(label)
        if (early !== undefined) return early
        const checked = await this.check(key)
        if (checked !== 'ok') return refuse(checked)
        return this.locked(() => this.add({ kind, label, key })).catch((e: unknown) => failureOf(e, this.deps.log('connections')))
      },
      'connection.setMachine': async ({ id, machineId, on }) =>
        this.locked(async () => {
          const machine = await target(this.deps, machineId)
          if (isRefusal(machine)) return machine
          const list = await loadConnections(this.deps.store.settings)
          if (list === undefined) return refuse('not_ready')
          const found = list.find((c) => c.id === id)
          if (found === undefined) return refuse('connection_unknown')
          if (!on && this.inUse(id, machineId) !== undefined) return await this.busy(found, machineId)
          const off = on ? found.off.filter((m) => m !== machineId) : [...new Set([...found.off, machineId])]
          await saveConnections(
            this.deps.store.settings,
            list.map((c) => (c.id === id ? { ...c, off } : c)),
          )
          this.changed()
          return OK
        }).catch((e: unknown) => failureOf(e, this.deps.log('connections'))),
      'connection.remove': async ({ id, confirm }) => {
        if (!confirm) return refuse('remove_confirm')
        return this.locked(async () => {
          const list = await loadConnections(this.deps.store.settings)
          if (list === undefined) return refuse('not_ready')
          const found = list.find((c) => c.id === id)
          if (found === undefined) return refuse('connection_unknown')
          const machineId = this.inUse(id)
          if (machineId !== undefined) return await this.busy(found, machineId)
          await saveConnections(
            this.deps.store.settings,
            list.filter((c) => c.id !== id),
          )
          await this.secrets.remove(id)
          this.changed()
          return OK
        }).catch((e: unknown) => failureOf(e, this.deps.log('connections')))
      },
    }
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async precheck(label: string): Promise<Refusal | undefined> {
    const list = await loadConnections(this.deps.store.settings)
    if (list === undefined) return refuse('not_ready')
    if (list.length >= HUB_CONNECTIONS_MAX) return refuse('connection_limit')
    if (await this.nameTaken(list, label)) return refuse('connection_name_taken')
    return undefined
  }

  private async nameTaken(list: StoredConnection[], label: string): Promise<boolean> {
    const wanted = label.toLowerCase()
    if (list.some((c) => c.label.toLowerCase() === wanted)) return true
    const { links } = this.deps
    for (const machine of await this.deps.machines()) {
      const providers = new Set([DEFAULT_PROVIDER, ...links.providersOf(machine.id).map((p) => p.id)])
      for (const provider of providers) {
        for (const account of links.accounts(machine.id, provider)) {
          if (account.api?.hub === true) continue
          if (account.label?.toLowerCase() === wanted || account.email?.toLowerCase() === wanted) return true
        }
      }
    }
    return false
  }

  private async check(key: string): Promise<Check> {
    try {
      const response = await this.send(`${this.base}/v1/models?limit=1`, {
        method: 'GET',
        headers: { [KEY_HEADER]: key, 'anthropic-version': '2023-06-01' },
        redirect: 'manual',
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      })
      await response.body?.cancel()
      if (response.status >= MIN_OK && response.status <= MAX_OK) return 'ok'
      return REJECTED.has(response.status) ? 'connection_key_rejected' : 'connection_unreachable'
    } catch {
      return 'connection_unreachable'
    }
  }

  private async add(input: { kind: StoredConnection['kind']; label: string; key: string }): Promise<Refusal | typeof OK> {
    const { settings } = this.deps.store
    const list = await loadConnections(settings)
    if (list === undefined) return refuse('not_ready')
    if (list.length >= HUB_CONNECTIONS_MAX) return refuse('connection_limit')
    if (await this.nameTaken(list, input.label)) return refuse('connection_name_taken')
    const id = this.freshId(list)
    await this.secrets.replace(id, { headers: { [KEY_HEADER]: input.key }, env: {} })
    try {
      await saveConnections(settings, [...list, { id, kind: input.kind, label: input.label, off: [] }])
    } catch (e) {
      await this.secrets.remove(id).catch(this.deps.log('connections'))
      this.deps.log('connections')(new Error(`saving the connection list failed: ${e instanceof Error ? e.name : 'error'}`))
      return refuse('not_ready')
    }
    this.changed()
    return OK
  }

  private freshId(list: StoredConnection[]): string {
    for (;;) {
      const id = randomBytes(ID_BYTES).toString('hex')
      if (!list.some((c) => c.id === id)) return id
    }
  }

  private inUse(accountId: string, machineId?: string): string | undefined {
    const { directory } = this.deps
    return directory
      .list()
      .find(
        (s) =>
          s.connected &&
          s.status !== 'ended' &&
          (machineId === undefined || s.machineId === machineId) &&
          (s.account === accountId || (s.sessionId !== undefined && directory.accountOf(s.sessionId) === accountId)),
      )?.machineId
  }

  private async busy(connection: StoredConnection, machineId: string): Promise<Refusal> {
    const name = (await this.deps.machines()).find((m) => m.id === machineId)?.name
    return refuse('connection_in_use', { connection: connection.label, machine: name ?? machineId })
  }
}
