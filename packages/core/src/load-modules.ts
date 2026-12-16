import { isAbsolute, resolve } from 'node:path'
import type { Adapter, HubPlugin } from '@scherff/sdk'
import type { AdapterEntry, PluginEntry } from './config/hub-config'

interface ModuleKind {
  label: string
  exportName: string
}

type Factory<T> = (options: Record<string, unknown>) => T | Promise<T>

function targetOf(module: string, base: string): string {
  if (module.startsWith('.') || isAbsolute(module)) return resolve(base, module)
  try {
    return Bun.resolveSync(module, base)
  } catch {
    return module
  }
}

function factoryOf<T>(exported: Record<string, unknown>, module: string, kind: ModuleKind): Factory<T> {
  const factory = exported[kind.exportName]
  if (typeof factory !== 'function') throw new Error(`${kind.label} module ${module} does not export ${kind.exportName}`)
  return factory as Factory<T>
}

export async function loadModules<T>(entries: AdapterEntry[], kind: ModuleKind, base: string): Promise<T[]> {
  const loaded: T[] = []
  for (const entry of entries) {
    let exported: Record<string, unknown>
    try {
      exported = (await import(targetOf(entry.module, base))) as Record<string, unknown>
    } catch (e) {
      throw new Error(`cannot load ${kind.label} module ${entry.module}`, { cause: e })
    }
    loaded.push(await factoryOf<T>(exported, entry.module, kind)(entry.options ?? {}))
  }
  return loaded
}

export function loadAdapters(entries: AdapterEntry[], base = process.cwd()): Promise<Adapter[]> {
  return loadModules<Adapter>(entries, { label: 'adapter', exportName: 'createAdapter' }, base)
}

export function loadPlugins(entries: PluginEntry[], base = process.cwd()): Promise<HubPlugin[]> {
  return loadModules<HubPlugin>(entries, { label: 'plugin', exportName: 'createPlugin' }, base)
}
