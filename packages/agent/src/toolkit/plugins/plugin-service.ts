import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { CommandArgs, CommandResult, ToolkitPluginOwned, ToolkitPluginPartRef, ToolkitPluginReadResult, ToolkitPluginSource } from '@scherff/protocol'
import type { RunGit } from '../../git/run-git'
import { AgentFailure } from '../../util/failure'
import { withCheckout, type Checkout } from './checkout'
import { pluginAt, stateOf } from './contents'
import { PART_FOLDERS, hashAt, measure, targetOf, within } from './files'
import { listed, marketAt, placeOf } from './market'

export interface PluginServiceDeps {
  git: RunGit
  memoryDir: string
  edit<T>(folders: readonly string[], change: (dir: string) => T): Promise<T>
  protocols?: string
}

type Apply = CommandArgs<'pluginApply'>
type Applied = CommandResult<'pluginApply'>

interface Ready extends ToolkitPluginOwned {
  from: string
}

const isSame = (a: ToolkitPluginPartRef, b: ToolkitPluginPartRef): boolean => a.kind === b.kind && a.name === b.name

function readyParts(root: string, parts: Apply['parts']): Ready[] {
  return parts.map(({ kind, name, path }) => {
    const from = within(root, path)
    const files = from === undefined ? undefined : measure(from)
    if (from === undefined || files === undefined || !('sha256' in files) || files.needsFolder) throw new AgentFailure('plugin_invalid', { name })
    return { kind, name, from, sha256: files.sha256 }
  })
}

function put(dir: string, ready: readonly Ready[], owned: readonly ToolkitPluginOwned[]): Applied {
  for (const part of ready) {
    const state = stateOf(dir, part, part.sha256, owned)
    if (state === 'clash' || state === 'changed') throw new AgentFailure('plugin_part_taken', { name: part.name })
  }
  mkdirSync(dir, { recursive: true })
  const staging = mkdtempSync(join(dir, '.scherff-plugin-'))
  let count = 0
  const aside = (target: string): void => {
    renameSync(target, join(staging, `old-${String((count += 1))}`))
  }
  try {
    const copies = ready.map((part) => ({ part, copy: join(staging, `new-${String((count += 1))}`) }))
    for (const { part, copy } of copies) cpSync(part.from, copy, { recursive: true, filter: (path) => !['.DS_Store', '.git'].includes(basename(path)) })
    for (const { part, copy } of copies) {
      const target = targetOf(dir, part)
      mkdirSync(dirname(target), { recursive: true })
      if (hashAt(target) !== undefined) aside(target)
      renameSync(copy, target)
    }
    const kept: ToolkitPluginPartRef[] = []
    for (const { kind, name, sha256 } of owned.filter((item) => !ready.some((part) => isSame(item, part)))) {
      const target = targetOf(dir, { kind, name })
      const now = hashAt(target)
      if (now === sha256) aside(target)
      else if (now !== undefined) kept.push({ kind, name })
    }
    return { parts: ready.map(({ kind, name, sha256 }) => ({ kind, name, sha256 })), kept }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

export class PluginService {
  constructor(private readonly deps: PluginServiceDeps) {}

  private checkout<T>(url: string, ref: string, use: (at: Checkout) => T | Promise<T>): Promise<T> {
    return withCheckout({ git: this.deps.git, protocols: this.deps.protocols ?? 'https' }, url, ref, use)
  }

  read(source: ToolkitPluginSource, owned: readonly ToolkitPluginOwned[]): Promise<ToolkitPluginReadResult> {
    const { memoryDir } = this.deps
    const result = (at: Checkout, url: string, path: string, entry: Record<string, unknown>): ToolkitPluginReadResult => {
      const plugin = pluginAt({ root: at.dir, path, entry }, memoryDir, owned)
      if (plugin === undefined) throw new AgentFailure('plugin_invalid', { name: source.plugin ?? url })
      return { kind: 'plugin', plugin: { ...plugin, origin: { url, commit: at.commit } } }
    }
    return this.checkout(source.url, source.ref ?? 'HEAD', (at) => {
      const market = marketAt(at.dir)
      if (market === undefined) {
        if (source.plugin !== undefined) throw new AgentFailure('plugin_not_found', { name: source.plugin })
        return result(at, source.url, '.', {})
      }
      const [first, second] = market.entries
      const entry = source.plugin === undefined && second === undefined ? first : market.entries.find((item) => item.name === source.plugin)
      if (entry === undefined && source.plugin === undefined) return { kind: 'market', market: listed(market) }
      const place = entry === undefined ? undefined : placeOf(market, entry)
      if (entry === undefined || place === undefined) throw new AgentFailure('plugin_not_found', { name: source.plugin ?? entry?.name ?? '' })
      const { path, elsewhere } = place
      if (elsewhere === undefined) return result(at, source.url, path, entry)
      return this.checkout(elsewhere.url, elsewhere.ref, (inner) => result(inner, elsewhere.url, path, entry))
    })
  }

  apply({ origin, parts, owned }: Apply): Promise<Applied> {
    const folders = [...new Set([...parts, ...owned].map((part) => PART_FOLDERS[part.kind]))]
    if (folders.length === 0) return Promise.resolve({ parts: [], kept: [] })
    const change = (ready: Ready[]): Promise<Applied> => this.deps.edit(folders, (dir) => put(dir, ready, owned))
    if (origin === undefined || parts.length === 0) return change([])
    return this.checkout(origin.url, origin.commit, (at) => change(readyParts(at.dir, parts)))
  }
}
