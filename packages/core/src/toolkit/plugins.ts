import { PLUGINS_MAX, TOOLKIT_LIST_MAX, toolkitIdFor } from '@scherff/protocol'
import type { ToolkitEntry, ToolkitImported, ToolkitPlugin, ToolkitPluginPartRef, ToolkitPluginServer, ToolkitPluginSource } from '@scherff/protocol'
import type { NoticeCode, NoticeParams, ToolkitPluginDraft, ToolkitPluginPanel, ToolkitPluginRecord, ToolkitPluginServerRow } from '@scherff/sdk'
import { isRefusal, target } from '../control/common'
import type { ControlDeps } from '../control/common'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers, Refusal } from '../input/common'
import { loadPlugins, savePlugins } from './plugin-store'
import { loadToolkit, upstreamAllowed } from './toolkit-store'

export interface PluginServer {
  name: string
  entry: ToolkitImported
  unset: string[]
}

export interface PluginServerList {
  add(servers: PluginServer[]): Promise<string[]>
  drop(ids: readonly string[]): Promise<void>
}

interface Draft extends Pick<ToolkitPluginDraft, 'state' | 'machineId' | 'source' | 'id' | 'market'> {
  plugin?: ToolkitPlugin
}

const WRITABLE = new Set(['new', 'same', 'update'])

const keyOf = (part: ToolkitPluginPartRef): string => `${part.kind} ${part.name}`
const sameSource = (a: ToolkitPluginSource, b: ToolkitPluginSource): boolean => a.url === b.url && a.ref === b.ref && a.plugin === b.plugin

function targetText(entry: ToolkitImported): string {
  return entry.kind === 'remote' ? entry.upstreamUrl : [entry.command, ...entry.args].join(' ')
}

export class ToolkitPlugins {
  private draft: Draft | undefined

  constructor(
    private readonly deps: ControlDeps,
    private readonly list: PluginServerList,
    private readonly allowLoopbackHttp: boolean,
  ) {}

  async panel(): Promise<ToolkitPluginPanel> {
    const installed = await loadPlugins(this.deps.store.settings)
    const { draft } = this
    if (draft === undefined) return { installed }
    const { plugin, ...rest } = draft
    const shown = plugin === undefined ? {} : { plugin: { ...plugin, servers: await this.rows(plugin.servers, draft.id) } }
    return { installed, draft: { ...rest, files: this.filesOf(draft.machineId), ...shown } }
  }

  actions(): ActionHandlers {
    return {
      'toolkitPlugin.read': ({ machineId, source }) => this.read(machineId, source),
      'toolkitPlugin.apply': ({ parts, servers }) => this.apply(parts, servers),
      'toolkitPlugin.cancel': () => {
        if (this.draft?.state === 'applying') return Promise.resolve(refuse('plugin_busy'))
        this.show(undefined)
        return Promise.resolve(OK)
      },
      'toolkitPlugin.remove': ({ id, confirm }) => (confirm ? this.remove(id) : Promise.resolve(refuse('remove_confirm'))),
    }
  }

  private show(draft: Draft | undefined): void {
    this.draft = draft
    this.deps.refresh()
  }

  private filesOf(machineId: string): ToolkitPluginDraft['files'] {
    const memory = this.deps.links.memoryOf(machineId)
    if (memory?.state !== 'synced') return 'not_synced'
    return memory.missingShared.some((path) => ['skills/', 'commands/', 'agents/'].includes(path)) ? 'not_shared' : 'ok'
  }

  private async rows(servers: readonly ToolkitPluginServer[], id: string | undefined): Promise<ToolkitPluginServerRow[]> {
    const { settings } = this.deps.store
    const listed = new Map((await loadToolkit(settings)).map((entry) => [entry.name, entry.id]))
    const own = (await loadPlugins(settings)).find((record) => record.id === id)?.servers ?? []
    return servers.map(({ name, entry, unset, reason }) => {
      if (entry === undefined) return { name, target: '', unset, state: 'unsupported', ...(reason === undefined ? {} : { reason }) }
      const row = { name, kind: entry.kind, target: targetText(entry), unset }
      if (entry.kind === 'remote' && !upstreamAllowed(entry.upstreamUrl, this.allowLoopbackHttp)) return { ...row, state: 'unsupported', reason: 'transport' }
      const taken = listed.get(name)
      if (taken === undefined) return { ...row, state: 'new' }
      return { ...row, state: own.includes(taken) ? 'have' : 'taken' }
    })
  }

  private async named(machineId: string, e: unknown): Promise<Refusal> {
    const refusal = failureOf(e, this.deps.log('toolkit'))
    const machine = (await this.deps.machines()).find((item) => item.id === machineId)?.name ?? machineId
    return refuse(refusal.code, { ...refusal.params, machine })
  }

  private async read(machineId: string, source: ToolkitPluginSource): Promise<typeof OK> {
    const { deps } = this
    if (this.draft !== undefined && this.draft.state !== 'ready') return refuse('plugin_busy')
    const machine = await target(deps, machineId)
    if (isRefusal(machine)) return machine
    if (!deps.links.supportsToolkitPlugins(machineId)) return refuse('toolkit_no_machine_support')
    const before = this.draft?.market === undefined || this.draft.source.url !== source.url ? undefined : this.draft
    const record = (await loadPlugins(deps.store.settings)).find((item) => sameSource(item.source, source))
    const reading: Draft = { state: 'reading', machineId, source, ...(record === undefined ? {} : { id: record.id }) }
    this.show(reading)
    try {
      const result = await deps.links.command(machineId, 'pluginRead', { source, owned: record?.parts ?? [] })
      if (this.draft !== reading) return OK
      this.show({ ...reading, state: 'ready', ...(result.kind === 'market' ? { market: result.market } : { plugin: result.plugin }) })
      return OK
    } catch (e) {
      if (this.draft === reading) this.show(before)
      return this.named(machineId, e)
    }
  }

  private async apply(parts: ToolkitPluginPartRef[], serverNames: string[]): Promise<typeof OK> {
    const { draft } = this
    if (draft?.plugin === undefined) return refuse('plugin_no_draft')
    if (draft.state !== 'ready') return refuse('plugin_busy')
    const { plugin } = draft
    const wanted = new Set(parts.map(keyOf))
    const chosen = plugin.parts.filter((part) => wanted.has(keyOf(part)) && WRITABLE.has(part.state))
    const open = new Set((await this.rows(plugin.servers, draft.id)).filter((row) => row.state === 'new').map((row) => row.name))
    const servers = plugin.servers.flatMap(({ name, entry, unset }) =>
      entry !== undefined && open.has(name) && serverNames.includes(name) ? [{ name, entry, unset }] : [],
    )
    if (chosen.length !== wanted.size || servers.length !== new Set(serverNames).size) return refuse('plugin_changed_since_read')
    if (chosen.length + servers.length === 0) return refuse('plugin_nothing_chosen')
    const full = await this.full(draft.id, servers.length)
    if (full !== undefined) return full
    const applying: Draft = { ...draft, state: 'applying' }
    this.show(applying)
    try {
      await this.install(applying, plugin, chosen, servers)
      this.show(undefined)
      return OK
    } catch (e) {
      this.show(draft)
      return this.named(draft.machineId, e)
    }
  }

  private async full(id: string | undefined, added: number): Promise<Refusal | undefined> {
    const { settings } = this.deps.store
    if (id === undefined && (await loadPlugins(settings)).length >= PLUGINS_MAX) return refuse('plugin_limit', { count: PLUGINS_MAX })
    if ((await loadToolkit(settings)).length + added > TOOLKIT_LIST_MAX) return refuse('toolkit_limit', { count: TOOLKIT_LIST_MAX })
    return undefined
  }

  private async install(draft: Draft, plugin: ToolkitPlugin, chosen: ToolkitPlugin['parts'], servers: PluginServer[]): Promise<void> {
    const { deps } = this
    const { settings } = deps.store
    const before = (await loadPlugins(settings)).find((record) => record.id === draft.id)
    const owned = before?.parts ?? []
    const done =
      chosen.length + owned.length === 0
        ? { parts: [], kept: [] }
        : await deps.links.command(draft.machineId, 'pluginApply', {
            origin: plugin.origin,
            parts: chosen.map(({ kind, name, path }) => ({ kind, name, path })),
            owned,
          })
    const kept = new Set(done.kept.map(keyOf))
    const save = async (ids: string[]): Promise<void> => {
      const list = await loadPlugins(settings)
      const record: ToolkitPluginRecord = {
        id: before?.id ?? toolkitIdFor(plugin.name, new Set(list.map((item) => item.id))),
        name: plugin.name,
        ...(plugin.version === undefined ? {} : { version: plugin.version }),
        source: draft.source,
        commit: plugin.origin.commit,
        parts: [...done.parts, ...owned.filter((part) => kept.has(keyOf(part)))],
        servers: [...(before?.servers ?? []), ...ids],
      }
      await savePlugins(settings, before === undefined ? [...list, record] : list.map((item) => (item.id === before.id ? record : item)))
    }
    await save(await this.list.add(servers))
    await this.tell(before === undefined ? 'toolkit_plugin_added' : 'toolkit_plugin_updated', { name: plugin.name }, done.kept)
  }

  private async tell(code: NoticeCode, params: NoticeParams, kept: readonly ToolkitPluginPartRef[]): Promise<void> {
    const { chat } = this.deps
    await chat.notice(code, params)
    if (kept.length > 0) await chat.notice('toolkit_plugin_kept', { ...params, items: kept.map((part) => part.name).join(', ') })
  }

  private async remove(id: string): Promise<typeof OK> {
    const { deps } = this
    const { settings } = deps.store
    if (this.draft?.state === 'applying') return refuse('plugin_busy')
    const record = (await loadPlugins(settings)).find((item) => item.id === id)
    if (record === undefined) return refuse('toolkit_unknown')
    let kept: ToolkitPluginPartRef[] = []
    if (record.parts.length > 0) {
      const carrier = (await deps.machines()).find(
        ({ id: machineId }) => deps.links.isOnline(machineId) && deps.links.supportsToolkitPlugins(machineId) && this.filesOf(machineId) === 'ok',
      )
      if (carrier === undefined) return refuse('plugin_no_machine')
      try {
        kept = (await deps.links.command(carrier.id, 'pluginApply', { parts: [], owned: record.parts })).kept
      } catch (e) {
        return this.named(carrier.id, e)
      }
    }
    await this.list.drop(record.servers)
    await savePlugins(
      settings,
      (await loadPlugins(settings)).filter((item) => item.id !== id),
    )
    if (this.draft?.id === id) this.draft = undefined
    await this.tell('toolkit_plugin_removed', { name: record.name }, kept)
    deps.refresh()
    return OK
  }
}

export function pluginEntry(id: string, { name, entry, unset }: PluginServer): ToolkitEntry {
  if (entry.kind === 'stdio') {
    return { id, name, kind: 'stdio', command: entry.command, args: entry.args, envNames: [...Object.keys(entry.env), ...unset], machines: 'all' }
  }
  const headerNames = [...Object.keys(entry.headers), ...unset]
  return { id, name, kind: 'remote', upstreamUrl: entry.upstreamUrl, auth: headerNames.length > 0 ? 'header' : 'none', headerNames }
}
