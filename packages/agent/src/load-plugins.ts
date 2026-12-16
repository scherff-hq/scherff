import { isAbsolute, resolve } from 'node:path'
import type { AgentPlugin } from './plugin'
import type { PluginEntry } from './config/agent-config'

type Factory = (options: Record<string, unknown>) => AgentPlugin | Promise<AgentPlugin>

function targetOf(module: string, base: string): string {
  if (module.startsWith('.') || isAbsolute(module)) return resolve(base, module)
  try {
    return Bun.resolveSync(module, base)
  } catch {
    return module
  }
}

export async function loadAgentPlugins(entries: readonly PluginEntry[], base: string): Promise<AgentPlugin[]> {
  const loaded: AgentPlugin[] = []
  for (const entry of entries) {
    let exported: Record<string, unknown>
    try {
      exported = (await import(targetOf(entry.module, base))) as Record<string, unknown>
    } catch (e) {
      throw new Error(`cannot load agent plugin module ${entry.module}`, { cause: e })
    }
    const factory = exported.createAgentPlugin
    if (typeof factory !== 'function') throw new Error(`agent plugin module ${entry.module} does not export createAgentPlugin`)
    loaded.push(await (factory as Factory)(entry.options ?? {}))
  }
  return loaded
}
