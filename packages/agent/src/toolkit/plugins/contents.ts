import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, normalize } from 'node:path'
import {
  PLUGIN_IGNORED_MAX,
  PLUGIN_NAME_MAX,
  PLUGIN_PARTS_MAX,
  PLUGIN_PART_NAME,
  PLUGIN_PART_NAME_MAX,
  PLUGIN_TEXT_MAX,
  TOOLKIT_LIST_MAX,
} from '@scherff/protocol'
import type { ToolkitPlugin, ToolkitPluginOwned, ToolkitPluginPart } from '@scherff/protocol'
import { hashAt, jsonAt, measure, shortened, targetOf, within } from './files'
import { serversOf } from './servers'

type Kind = ToolkitPluginPart['kind']
type Json = Record<string, unknown>
type Found = Pick<ToolkitPluginPart, 'kind' | 'name' | 'path'>

const MANIFEST = '.claude-plugin/plugin.json'
const SKILL_FILE = 'SKILL.md'
const MARKDOWN = '.md'
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/
const LEFT_OUT: Record<string, readonly string[]> = {
  hooks: ['hooks'],
  lsp: ['lspServers', '.lsp.json'],
  monitors: ['monitors'],
  'output-styles': ['output-styles', 'outputStyles'],
  themes: ['themes'],
  settings: ['settings.json', 'settings'],
  userConfig: ['userConfig'],
  bin: ['bin'],
}

export interface PluginAt {
  root: string
  path: string
  entry: Json
}

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value !== '' ? shortened(value, max) : undefined)

function pathsOf(standard: string, ...declared: unknown[]): string[] {
  return [...new Set([standard, ...declared.flat().filter((item) => typeof item === 'string')].map((path) => normalize(path).replace(/\/$/, '')))]
}

function descriptionOf(file: string): string | undefined {
  try {
    const front = FRONTMATTER.exec(readFileSync(file, 'utf8'))?.[1]
    const parsed: unknown = front === undefined ? undefined : Bun.YAML.parse(front)
    return typeof parsed === 'object' && parsed !== null ? text((parsed as Json).description, PLUGIN_TEXT_MAX) : undefined
  } catch {
    return undefined
  }
}

class Finder {
  readonly found = new Map<string, Found>()
  readonly nested: string[] = []

  constructor(private readonly dir: string) {}

  private add(kind: Kind, name: string, path: string): void {
    if (!this.found.has(`${kind} ${name}`)) this.found.set(`${kind} ${name}`, { kind, name, path })
  }

  skills(path: string, ownName: string): void {
    const full = within(this.dir, path)
    if (full === undefined || !statSync(full).isDirectory()) return
    if (existsSync(join(full, SKILL_FILE))) {
      this.add('skill', path === '.' ? ownName : basename(path), path)
      return
    }
    for (const name of readdirSync(full).sort()) if (existsSync(join(full, name, SKILL_FILE))) this.add('skill', name, join(path, name))
  }

  documents(kind: 'command' | 'agent', path: string): void {
    const full = within(this.dir, path)
    if (full === undefined) return
    if (!statSync(full).isDirectory()) {
      if (path.endsWith(MARKDOWN)) this.add(kind, basename(path, MARKDOWN), path)
      return
    }
    for (const item of readdirSync(full, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (item.isDirectory()) this.nested.push(join(path, item.name))
      else if (item.name.endsWith(MARKDOWN) && item.name.toLowerCase() !== 'readme.md')
        this.add(kind, item.name.slice(0, -MARKDOWN.length), join(path, item.name))
    }
  }
}

export function stateOf(
  memoryDir: string,
  part: Pick<Found, 'kind' | 'name'>,
  sha256: string,
  owned: readonly ToolkitPluginOwned[],
): ToolkitPluginPart['state'] {
  const now = hashAt(targetOf(memoryDir, part))
  if (now === undefined) return 'new'
  if (now === sha256) return 'same'
  const record = owned.find((item) => item.kind === part.kind && item.name === part.name)
  if (record === undefined) return 'clash'
  return now === record.sha256 ? 'update' : 'changed'
}

function judged(root: string, memoryDir: string, found: Found, owned: readonly ToolkitPluginOwned[]): ToolkitPluginPart {
  const full = join(root, found.path)
  const part = { ...found, name: found.name.slice(0, PLUGIN_PART_NAME_MAX) }
  const files = measure(full)
  if ('refused' in files) return { ...part, state: 'unsupported', reason: files.refused }
  const description = descriptionOf(found.kind === 'skill' ? join(full, SKILL_FILE) : full)
  const described = { ...part, ...(description === undefined ? {} : { description }) }
  if (found.name.length > PLUGIN_PART_NAME_MAX || !PLUGIN_PART_NAME.test(found.name)) return { ...described, state: 'unsupported', reason: 'name' }
  if (files.needsFolder) return { ...described, state: 'unsupported', reason: 'needs_folder' }
  return { ...described, state: stateOf(memoryDir, found, files.sha256, owned) }
}

function foundIn(dir: string, manifest: Json, entry: Json, ownName: string): Finder {
  const finder = new Finder(dir)
  for (const item of pathsOf('skills', manifest.skills, entry.skills)) finder.skills(item, ownName)
  if (finder.found.size === 0) finder.skills('.', ownName)
  for (const item of pathsOf('commands', manifest.commands, entry.commands)) finder.documents('command', item)
  for (const item of pathsOf('agents', manifest.agents, entry.agents)) finder.documents('agent', item)
  return finder
}

function leftOutOf(dir: string, manifest: Json, entry: Json): string[] {
  const present = (item: string): boolean => manifest[item] !== undefined || entry[item] !== undefined || existsSync(join(dir, item))
  return Object.entries(LEFT_OUT).flatMap(([label, names]) => (names.some(present) ? [label] : []))
}

function labelsOf(manifest: Json, entry: Json): Pick<ToolkitPlugin, 'version' | 'description'> {
  const pick = (field: string, max: number): string | undefined => text(manifest[field], max) ?? text(entry[field], max)
  const version = pick('version', PLUGIN_NAME_MAX)
  const description = pick('description', PLUGIN_TEXT_MAX)
  return { ...(version === undefined ? {} : { version }), ...(description === undefined ? {} : { description }) }
}

export function pluginAt(at: PluginAt, memoryDir: string, owned: readonly ToolkitPluginOwned[]): Omit<ToolkitPlugin, 'origin'> | undefined {
  const { root, path, entry } = at
  const dir = within(root, path)
  if (dir === undefined || !statSync(dir).isDirectory()) return undefined
  const manifest = jsonAt(dir, MANIFEST) ?? {}
  const name = text(manifest.name, PLUGIN_NAME_MAX) ?? text(entry.name, PLUGIN_NAME_MAX)
  const finder = foundIn(dir, manifest, entry, name ?? 'skill')
  const servers = serversOf(dir, [manifest.mcpServers, entry.mcpServers].flat())
  if (name === undefined && finder.found.size === 0 && servers.length === 0) return undefined
  const found = [...finder.found.values()].slice(0, PLUGIN_PARTS_MAX)
  const ignored = [...leftOutOf(dir, manifest, entry), ...finder.nested.map((item) => item.slice(0, PLUGIN_NAME_MAX))]
  return {
    name: name ?? 'plugin',
    ...labelsOf(manifest, entry),
    parts: found.map((part) => judged(root, memoryDir, { ...part, path: normalize(join(path, part.path)) }, owned)),
    servers: servers.slice(0, TOOLKIT_LIST_MAX),
    ignored: ignored.slice(0, PLUGIN_IGNORED_MAX),
  }
}
