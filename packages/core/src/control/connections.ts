import { randomBytes } from 'node:crypto'
import { HUB_CONNECTIONS_MAX, connectionBaseUrlSchema, connectionContextSchema } from '@scherff/protocol'
import type { HubConnection } from '@scherff/protocol'
import type { ConnectionChecks, ConnectionPanel, IntentResult } from '@scherff/sdk'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers, Refusal } from '../input/common'
import { KEY_HEADER, NO_CHECKS, loadConnections, saveConnections } from '../connections/connection-store'
import type { StoredConnection, Wire } from '../connections/connection-store'
import { ANTHROPIC_BASE, GEMINI_BASE, checkable, probe, probeWire } from '../connections/kinds'
import type { ToolkitSecrets } from '../toolkit/secrets'
import { DEFAULT_PROVIDER } from '../providers'
import { isRefusal, target } from './common'
import type { ControlDeps } from './common'

const ID_BYTES = 4
const LEGACY_KINDS = ['anthropic']

export interface ConnectionOptions {
  secrets: ToolkitSecrets
  fetch?: typeof fetch
  upstream?: string
}

export class ConnectionHub {
  readonly secrets: ToolkitSecrets
  private readonly send: typeof fetch
  private readonly base: string
  private queue: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly deps: ControlDeps,
    options: ConnectionOptions,
  ) {
    this.secrets = options.secrets
    this.send = options.fetch ?? fetch
    this.base = (options.upstream ?? ANTHROPIC_BASE).replace(/\/$/, '')
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  async panel(): Promise<ConnectionPanel[] | undefined> {
    return (await loadConnections(this.deps.store.settings))?.map(({ id, kind, label, context, off, checks }) => ({
      id,
      kind,
      label,
      ...(context === undefined ? {} : { context }),
      off,
      ...(checkable({ kind }) ? { checks: checks ?? NO_CHECKS } : {}),
    }))
  }

  async forMachine(machineId: string): Promise<HubConnection[] | undefined> {
    const list = await loadConnections(this.deps.store.settings)
    if (list === undefined) this.deps.log('connections')(new Error('the stored connection list cannot be read; machines keep what they have'))
    const kinds = this.deps.links.connectionKindsOf(machineId) ?? LEGACY_KINDS
    return list
      ?.filter((c) => !c.off.includes(machineId) && kinds.includes(c.kind))
      .map(({ id, kind, label, context }) => ({ id, kind, label, ...(context === undefined ? {} : { context }) }))
  }

  actions(): ActionHandlers {
    return {
      'connection.save': async ({ kind, label, key, baseUrl: rawBaseUrl, context }) => {
        const parsedUrl = rawBaseUrl === undefined ? undefined : connectionBaseUrlSchema.safeParse(rawBaseUrl)
        if (parsedUrl !== undefined && !parsedUrl.success) return refuse('connection_url_invalid')
        if (context !== undefined && !connectionContextSchema.safeParse(context).success) return refuse('connection_context_invalid')
        const baseUrl = parsedUrl?.data
        if (kind !== 'openai' && key === undefined) return refuse('connection_key_required')
        if (kind === 'openai' && baseUrl === undefined) return refuse('connection_url_required')
        const early = await this.precheck(label)
        if (early !== undefined) return early
        const checked = await this.check(kind, baseUrl, key, context)
        if ('code' in checked) return checked
        const input = {
          kind,
          label,
          key,
          wire: checked.wire,
          baseUrl: kind === 'openai' ? baseUrl : undefined,
          context: kind === 'anthropic' ? undefined : context,
        }
        return this.locked(() => this.add(input)).catch((e: unknown) => failureOf(e, this.deps.log('connections')))
      },
      'connection.setMachine': ({ id, machineId, on }) => this.setMachine(id, machineId, on),
      'connection.setCheck': ({ id, check, on }) => this.setCheck(id, check, on),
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

  private setMachine(id: string, machineId: string, on: boolean): Promise<IntentResult> {
    return this.locked(async () => {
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
    }).catch((e: unknown) => failureOf(e, this.deps.log('connections')))
  }

  private setCheck(id: string, check: keyof ConnectionChecks, on: boolean): Promise<IntentResult> {
    return this.locked(async () => {
      const list = await loadConnections(this.deps.store.settings)
      if (list === undefined) return refuse('not_ready')
      if (!list.some((c) => c.id === id && checkable(c))) return refuse('connection_unknown')
      await saveConnections(
        this.deps.store.settings,
        list.map((c) => (c.id === id ? { ...c, checks: { ...(c.checks ?? NO_CHECKS), [check]: on } } : c)),
      )
      this.changed()
      return OK
    }).catch((e: unknown) => failureOf(e, this.deps.log('connections')))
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

  private async check(
    kind: StoredConnection['kind'],
    baseUrl: string | undefined,
    key: string | undefined,
    context: number | undefined,
  ): Promise<Refusal | { wire?: Wire }> {
    const address = this.addressOf(kind, baseUrl)
    const listed = await probe(kind, address, key, this.send, kind === 'openai' && context === undefined)
    if (listed !== 'ok') return refuse(listed)
    if (kind !== 'openai') return {}
    const wire = await probeWire(address, key, this.send)
    return wire === 'messages' || wire === 'chat' ? { wire } : refuse(wire)
  }

  private addressOf(kind: StoredConnection['kind'], baseUrl: string | undefined): string {
    if (kind === 'anthropic') return this.base
    return kind === 'gemini' ? GEMINI_BASE : (baseUrl ?? '')
  }

  private async add(input: {
    kind: StoredConnection['kind']
    label: string
    key?: string | undefined
    baseUrl?: string | undefined
    wire?: Wire | undefined
    context?: number | undefined
  }): Promise<Refusal | typeof OK> {
    const { settings } = this.deps.store
    const list = await loadConnections(settings)
    if (list === undefined) return refuse('not_ready')
    if (list.length >= HUB_CONNECTIONS_MAX) return refuse('connection_limit')
    if (await this.nameTaken(list, input.label)) return refuse('connection_name_taken')
    const id = this.freshId(list)
    await this.secrets.replace(id, { headers: input.key === undefined ? {} : { [KEY_HEADER]: input.key }, env: {} })
    const entry: StoredConnection = {
      id,
      kind: input.kind,
      label: input.label,
      ...(input.baseUrl === undefined ? {} : { baseUrl: input.baseUrl }),
      ...(input.wire === undefined ? {} : { wire: input.wire }),
      ...(input.context === undefined ? {} : { context: input.context }),
      off: [],
    }
    try {
      await saveConnections(settings, [...list, entry])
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
