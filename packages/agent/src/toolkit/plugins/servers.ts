import { TOOLKIT_NAME, TOOLKIT_NAME_MAX, toolkitImportedSchema } from '@scherff/protocol'
import type { ToolkitPluginServer } from '@scherff/protocol'
import { z } from 'zod'
import { jsonAt } from './files'

const VARIABLE = '${'
const strings = z.record(z.string(), z.string()).default({})
const remoteSchema = z.object({ type: z.string().optional(), url: z.string(), headers: strings })
const stdioSchema = z.object({ command: z.string(), args: z.array(z.string()).default([]), env: strings })

type Json = Record<string, unknown>

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function split(values: Record<string, string>): { known: Record<string, string>; unset: string[] } {
  const entries = Object.entries(values)
  return {
    known: Object.fromEntries(entries.filter(([, value]) => value !== '' && !value.includes(VARIABLE))),
    unset: entries.filter(([, value]) => value === '' || value.includes(VARIABLE)).map(([name]) => name),
  }
}

function finished(name: string, entry: unknown, unset: string[]): ToolkitPluginServer {
  const checked = toolkitImportedSchema.safeParse(entry)
  return checked.success ? { name, entry: checked.data, unset } : { name, unset: [], reason: 'invalid' }
}

function serverOf(name: string, raw: unknown): ToolkitPluginServer {
  const refused = (reason: ToolkitPluginServer['reason']): ToolkitPluginServer => ({ name: name.slice(0, TOOLKIT_NAME_MAX), unset: [], reason })
  if (name.length > TOOLKIT_NAME_MAX || !TOOLKIT_NAME.test(name)) return refused('name')
  const remote = remoteSchema.safeParse(raw)
  if (remote.success) {
    const { type, url, headers } = remote.data
    if (type !== undefined && !['http', 'streamable-http'].includes(type)) return refused('transport')
    if (url.includes(VARIABLE)) return refused('variable')
    const { known, unset } = split(headers)
    return finished(name, { kind: 'remote', upstreamUrl: url, headers: known }, unset)
  }
  const stdio = stdioSchema.safeParse(raw)
  if (!stdio.success) return refused('invalid')
  const { command, args, env } = stdio.data
  const text = [command, ...args].join(' ')
  if (text.includes('CLAUDE_PLUGIN_ROOT') || Object.values(env).some((value) => value.includes('CLAUDE_PLUGIN_ROOT'))) return refused('needs_folder')
  if (text.includes(VARIABLE)) return refused('variable')
  const { known, unset } = split(env)
  return finished(name, { kind: 'stdio', command, args, env: known }, unset)
}

export function serversOf(root: string, declared: unknown): ToolkitPluginServer[] {
  const files = [declared].flat().filter((item) => typeof item === 'string')
  const inline = [declared].flat().filter(isJson)
  const found = new Map<string, ToolkitPluginServer>()
  for (const source of [...['.mcp.json', ...files].map((path) => jsonAt(root, path)), ...inline]) {
    if (source === undefined) continue
    const map = isJson(source.mcpServers) ? source.mcpServers : source
    for (const [name, raw] of Object.entries(map)) if (name !== '' && !found.has(name)) found.set(name, serverOf(name, raw))
  }
  return [...found.values()]
}
