import { randomBytes } from 'node:crypto'
import { MAX_FRAME_BYTES, TOOLKIT_CREDENTIAL_MAX, toolkitEntrySchema, toolkitIdFor } from '@scherff/protocol'
import type { ToolkitEntry, ToolkitImported, ToolkitSettings } from '@scherff/protocol'
import type { HubConnection } from '@scherff/protocol'
import type { ToolkitPanel } from '@scherff/sdk'
import { isRefusal, target } from '../control/common'
import type { ControlDeps } from '../control/common'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers, Refusal } from '../input/common'
import { ToolkitChecks } from './checks'
import { hashToken } from '../wire/machine-registry'
import type { Machine } from '../wire/machine-registry'
import { ToolkitPlugins, pluginEntry } from './plugins'
import type { PluginServer } from './plugins'
import type { ToolkitSecrets } from './secrets'
import { loadToolkit, proxyBaseOf, saveToolkit, upstreamAllowed } from './toolkit-store'

const TOKEN_BYTES = 32
const FIRST_CHECK_MS = 60_000

export interface ToolkitOptions {
  secrets: ToolkitSecrets
  allowLoopbackHttp?: boolean
  fetch?: typeof fetch
}

function appliesTo(entry: ToolkitEntry, machineId: string): boolean {
  return entry.kind === 'remote' || entry.machines === 'all' || entry.machines.includes(machineId)
}

function entryFor(id: string, name: string, machineId: string, imported: ToolkitImported): ToolkitEntry {
  if (imported.kind === 'stdio') {
    return { id, name, kind: 'stdio', command: imported.command, args: imported.args, envNames: Object.keys(imported.env), machines: [machineId] }
  }
  const headerNames = Object.keys(imported.headers)
  return { id, name, kind: 'remote', upstreamUrl: imported.upstreamUrl, auth: headerNames.length > 0 ? 'header' : 'none', headerNames }
}

export interface ConnectionList {
  forMachine(machineId: string): Promise<HubConnection[] | undefined>
}

export class ToolkitHub {
  readonly secrets: ToolkitSecrets
  private readonly allowLoopbackHttp: boolean
  private readonly delivered = new Set<string>()
  private readonly sending = new Map<string, Promise<void>>()
  private readonly checks: ToolkitChecks
  private readonly plugins: ToolkitPlugins
  private connections: ConnectionList | undefined

  constructor(
    private readonly deps: ControlDeps,
    options: ToolkitOptions,
  ) {
    this.secrets = options.secrets
    this.allowLoopbackHttp = options.allowLoopbackHttp ?? false
    this.checks = new ToolkitChecks({
      secrets: options.secrets,
      now: () => deps.clock.now(),
      changed: deps.refresh,
      failure: deps.log('toolkit'),
      allowLoopbackHttp: this.allowLoopbackHttp,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    })
    this.plugins = new ToolkitPlugins(deps, { add: (servers) => this.addAll(servers), drop: (ids) => this.drop(ids) }, this.allowLoopbackHttp)
  }

  setConnections(source: ConnectionList): void {
    this.connections = source
  }

  attach(): () => void {
    const failure = this.deps.log('toolkit')
    const { links, clock } = this.deps
    const first = clock.setTimeout(() => {
      this.checkAll().catch(failure)
    }, FIRST_CHECK_MS)
    const stops = [
      links.onMessage('hello', (machineId) => {
        this.delivered.delete(machineId)
        this.send(machineId).catch(failure)
      }),
      links.onMessage('toolkitStatus', (machineId, msg) => {
        if (msg.status.credential || this.delivered.has(machineId)) return
        this.send(machineId, true).catch(failure)
      }),
    ]
    return () => {
      clock.clearTimeout(first)
      for (const stop of stops) stop()
    }
  }

  async panel(): Promise<ToolkitPanel> {
    const { deps } = this
    const entries = await loadToolkit(deps.store.settings)
    const base = proxyBaseOf(deps.config.agent.url, deps.config.agent.path)
    const issued: string[] = []
    for (const machine of await deps.machines()) if (await deps.store.toolkitTokens.has(machine.id)) issued.push(machine.id)
    return {
      entries: await Promise.all(
        entries.map(async (entry) => {
          const check = this.checks.of(entry.id)
          return { entry, set: await this.secrets.names(entry.id), ...(check === undefined ? {} : { check }) }
        }),
      ),
      ...(base === '' ? {} : { proxyBase: base }),
      issued,
      plugins: await this.plugins.panel(),
    }
  }

  broadcast(): void {
    const { deps } = this
    deps
      .machines()
      .then(async (machines) => {
        for (const machine of machines) if (deps.links.isOnline(machine.id)) await this.send(machine.id)
      })
      .catch(deps.log('toolkit'))
  }

  private async checkAll(): Promise<void> {
    for (const entry of await loadToolkit(this.deps.store.settings)) if (this.checks.of(entry.id) === undefined) await this.checks.start(entry)
    this.deps.refresh()
  }

  actions(): ActionHandlers {
    return { ...this.listActions(), ...this.machineActions(), ...this.plugins.actions() }
  }

  private listActions(): ActionHandlers {
    const { deps } = this
    return {
      'toolkit.save': async ({ entry }) => {
        if (entry.kind === 'remote' && !upstreamAllowed(entry.upstreamUrl, this.allowLoopbackHttp)) return refuse('toolkit_url_insecure')
        const list = await loadToolkit(deps.store.settings)
        if (list.some((other) => other.name === entry.name && other.id !== entry.id)) return refuse('toolkit_name_taken')
        const at = list.findIndex((other) => other.id === entry.id)
        await saveToolkit(deps.store.settings, at === -1 ? [...list, entry] : list.map((other, i) => (i === at ? entry : other)))
        if (entry.kind === 'remote') await this.secrets.keep(entry.id, 'header', entry.headerNames)
        else await this.secrets.keep(entry.id, 'env', entry.envNames)
        await this.checks.start(entry)
        this.changed()
        return OK
      },
      'toolkit.setSecret': async ({ id, field, name, value }) => {
        const entry = (await loadToolkit(deps.store.settings)).find((e) => e.id === id)
        if (entry === undefined) return refuse('toolkit_unknown')
        const names = entry.kind === 'remote' ? (field === 'header' ? entry.headerNames : []) : field === 'env' ? entry.envNames : []
        if (!names.includes(name)) return refuse('toolkit_secret_name')
        await this.secrets.set(id, field, name, value)
        await this.checks.start(entry)
        this.changed()
        return OK
      },
      'toolkit.check': async ({ id }) => {
        const entry = (await loadToolkit(deps.store.settings)).find((e) => e.id === id)
        if (entry === undefined) return refuse('toolkit_unknown')
        await this.checks.start(entry)
        deps.refresh()
        return OK
      },
      'toolkit.remove': async ({ id, confirm }) => {
        if (!confirm) return refuse('remove_confirm')
        if (!(await loadToolkit(deps.store.settings)).some((e) => e.id === id)) return refuse('toolkit_unknown')
        await this.drop([id])
        return OK
      },
    }
  }

  private machineActions(): ActionHandlers {
    const { deps } = this
    const failure = deps.log('toolkit')
    return {
      'toolkit.import': async ({ machineId, provider, accountId, name }) => {
        const machine = await this.capable(machineId)
        if (isRefusal(machine)) return machine
        try {
          const imported = await deps.links.command(machineId, 'toolkitImport', { provider, accountId, name })
          const refused = await this.adopt(machineId, { provider, accountId, name }, imported)
          if (refused !== undefined) return refused
          await deps.chat.notice('toolkit_imported', { name, machine: machine.name })
          return OK
        } catch (e) {
          return failureOf(e, failure)
        }
      },
      'toolkit.replace': async ({ machineId, id, provider, accountId }) => {
        const machine = await this.capable(machineId)
        if (isRefusal(machine)) return machine
        const entry = (await loadToolkit(deps.store.settings)).find((e) => e.id === id)
        if (entry === undefined) return refuse('toolkit_unknown')
        const clash = deps.links
          .toolkitOf(machineId)
          ?.entries.some((item) => item.id === id && item.provider === provider && item.accountId === accountId && item.state === 'clash')
        if (clash !== true) return refuse(this.replaceRefusal(machineId, id, provider, accountId))
        try {
          const { backup } = await deps.links.command(machineId, 'toolkitReplace', { provider, accountId, name: entry.name })
          await deps.chat.notice('toolkit_replaced', { name: entry.name, machine: machine.name, backup })
          deps.refresh()
          return OK
        } catch (e) {
          return failureOf(e, failure)
        }
      },
      'toolkit.forget': async ({ machineId, provider, accountId, name }) => {
        const machine = await this.capable(machineId)
        if (isRefusal(machine)) return machine
        try {
          await deps.links.command(machineId, 'toolkitForget', { provider, accountId, name })
          deps.refresh()
          return OK
        } catch (e) {
          return failureOf(e, failure)
        }
      },
      'toolkit.rotateCredential': async ({ machineId }) => {
        if (!(await deps.machines()).some((m) => m.id === machineId)) return refuse('no_machine')
        await deps.store.toolkitTokens.remove(machineId)
        this.delivered.delete(machineId)
        if (deps.links.isOnline(machineId) && deps.links.supportsToolkit(machineId)) await this.send(machineId)
        deps.refresh()
        return OK
      },
    }
  }

  private async addAll(servers: PluginServer[]): Promise<string[]> {
    const { settings } = this.deps.store
    const list = await loadToolkit(settings)
    const added: ToolkitEntry[] = []
    for (const server of servers) {
      const entry = pluginEntry(toolkitIdFor(server.name, new Set([...list, ...added].map((e) => e.id))), server)
      const { entry: imported } = server
      await this.secrets.replace(entry.id, imported.kind === 'remote' ? { headers: imported.headers, env: {} } : { headers: {}, env: imported.env })
      added.push(entry)
    }
    if (added.length === 0) return []
    await saveToolkit(settings, [...list, ...added])
    for (const entry of added) await this.checks.start(entry)
    this.changed()
    return added.map((entry) => entry.id)
  }

  private async drop(ids: readonly string[]): Promise<void> {
    const { settings } = this.deps.store
    const list = await loadToolkit(settings)
    const gone = list.filter((e) => ids.includes(e.id))
    if (gone.length === 0) return
    await saveToolkit(
      settings,
      list.filter((e) => !ids.includes(e.id)),
    )
    for (const { id } of gone) {
      await this.secrets.remove(id)
      this.checks.forget(id)
    }
    this.changed()
  }

  private changed(): void {
    this.broadcast()
    this.deps.refresh()
  }

  private async capable(machineId: string): Promise<Machine | Refusal> {
    const machine = await target(this.deps, machineId)
    if (isRefusal(machine)) return machine
    return this.deps.links.supportsToolkit(machineId) ? machine : refuse('toolkit_no_machine_support')
  }

  private replaceRefusal(machineId: string, id: string, provider: string, accountId: string): 'toolkit_replace_changed' | 'toolkit_replace_stale' {
    const state = this.deps.links
      .toolkitOf(machineId)
      ?.entries.find((item) => item.id === id && item.provider === provider && item.accountId === accountId)?.state
    return state === 'changed' ? 'toolkit_replace_changed' : 'toolkit_replace_stale'
  }

  private reported(machineId: string, at: { provider: string; accountId: string; name: string }, imported: ToolkitImported): boolean {
    const found = this.deps.links
      .toolkitOf(machineId)
      ?.found.find((item) => item.provider === at.provider && item.accountId === at.accountId && item.name === at.name)
    if (found === undefined) return false
    return imported.kind === 'remote'
      ? found.kind === 'remote' && found.url === imported.upstreamUrl
      : found.kind === 'stdio' && found.command === imported.command
  }

  private async adopt(machineId: string, at: { provider: string; accountId: string; name: string }, imported: ToolkitImported): Promise<Refusal | undefined> {
    const { deps } = this
    const { name } = at
    if (!this.reported(machineId, at, imported)) return refuse('toolkit_changed_since_scan')
    if (imported.kind === 'remote' && !upstreamAllowed(imported.upstreamUrl, this.allowLoopbackHttp)) return refuse('toolkit_url_insecure')
    const list = await loadToolkit(deps.store.settings)
    if (list.some((e) => e.name === name)) return refuse('toolkit_name_taken')
    const made = toolkitEntrySchema.safeParse(entryFor(toolkitIdFor(name, new Set(list.map((e) => e.id))), name, machineId, imported))
    if (!made.success) return refuse('toolkit_invalid')
    const entry = made.data
    await this.secrets.replace(entry.id, imported.kind === 'remote' ? { headers: imported.headers, env: {} } : { headers: {}, env: imported.env })
    await saveToolkit(deps.store.settings, [...list, entry])
    await this.checks.start(entry)
    this.changed()
    return undefined
  }

  private async mint(machineId: string): Promise<string> {
    const token = randomBytes(TOKEN_BYTES).toString('base64url')
    await this.deps.store.toolkitTokens.set(machineId, hashToken(token), this.deps.clock.now())
    return token
  }

  private async settingsFor(machineId: string, credential: string | undefined): Promise<ToolkitSettings> {
    const { deps } = this
    const list = (await loadToolkit(deps.store.settings)).filter((entry) => appliesTo(entry, machineId))
    const stdioEnv: Record<string, Record<string, string>> = {}
    for (const entry of list) if (entry.kind === 'stdio') stdioEnv[entry.id] = (await this.secrets.get(entry.id)).env
    const connections = deps.links.supportsHubConnections(machineId) ? await this.connections?.forMachine(machineId) : undefined
    return {
      list,
      proxyBase: proxyBaseOf(deps.config.agent.url, deps.config.agent.path),
      ...(connections === undefined ? {} : { connections }),
      ...(credential === undefined ? {} : { credential }),
      ...(Object.keys(stdioEnv).length === 0 ? {} : { stdioEnv }),
    }
  }

  private send(machineId: string, remint = false): Promise<void> {
    const next = (this.sending.get(machineId) ?? Promise.resolve()).catch(() => undefined).then(() => this.deliver(machineId, remint))
    const tail = next.catch(() => undefined)
    this.sending.set(machineId, tail)
    void tail.then(() => {
      if (this.sending.get(machineId) === tail) this.sending.delete(machineId)
    })
    return next
  }

  private async deliver(machineId: string, remint: boolean): Promise<void> {
    const { deps } = this
    if (!deps.links.supportsToolkit(machineId)) return
    const probe = await this.settingsFor(machineId, undefined)
    if (Buffer.byteLength(JSON.stringify(probe)) + TOOLKIT_CREDENTIAL_MAX + 32 > MAX_FRAME_BYTES) {
      const name = (await deps.machines()).find((machine) => machine.id === machineId)?.name ?? machineId
      await deps.chat.notice('toolkit_too_large', { machine: name })
      return
    }
    const fresh = remint || !(await deps.store.toolkitTokens.has(machineId))
    const credential = fresh ? await this.mint(machineId) : undefined
    if (credential !== undefined) this.delivered.add(machineId)
    const sent = deps.links.toolkitSettings(machineId, await this.settingsFor(machineId, credential))
    if (!sent && credential !== undefined) {
      this.delivered.delete(machineId)
      await deps.store.toolkitTokens.remove(machineId)
    }
  }
}
