import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { ToolkitPluginPartRef } from '@scherff/protocol'

const JSON_MAX_BYTES = 4 * 1024 * 1024
const PART_MAX_BYTES = 5 * 1024 * 1024
const PART_MAX_FILES = 500
const SKIPPED = new Set(['.DS_Store', '.git'])
const FOLDER_VARIABLE = 'CLAUDE_PLUGIN_ROOT'

export const PART_FOLDERS = { skill: 'skills/', command: 'commands/', agent: 'agents/' } as const

export function targetOf(memoryDir: string, part: ToolkitPluginPartRef): string {
  return join(memoryDir, PART_FOLDERS[part.kind], part.kind === 'skill' ? part.name : `${part.name}.md`)
}

export function within(root: string, path: string): string | undefined {
  const full = join(root, path)
  if (!existsSync(full)) return undefined
  const from = relative(realpathSync(root), realpathSync(full))
  return from === '..' || from.startsWith(`..${sep}`) ? undefined : full
}

export function jsonAt(root: string, path: string): Record<string, unknown> | undefined {
  const full = within(root, path)
  if (full === undefined || !lstatSync(full).isFile() || lstatSync(full).size > JSON_MAX_BYTES) return undefined
  try {
    const value: unknown = JSON.parse(readFileSync(full, 'utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

export const shortened = (value: string, max: number): string => (value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`)

export type PartFiles = { sha256: string; needsFolder: boolean } | { refused: 'link' | 'too_large' }

export function measure(path: string): PartFiles {
  const files: string[] = []
  const visit = (at: string): 'link' | undefined => {
    const stat = lstatSync(at)
    if (stat.isFile()) files.push(at)
    else if (!stat.isDirectory()) return 'link'
    else for (const name of readdirSync(at)) if (!SKIPPED.has(name) && visit(join(at, name)) !== undefined) return 'link'
    return undefined
  }
  if (visit(path) !== undefined) return { refused: 'link' }
  const size = files.reduce((sum, file) => sum + lstatSync(file).size, 0)
  if (files.length > PART_MAX_FILES || size > PART_MAX_BYTES) return { refused: 'too_large' }
  const hash = createHash('sha256')
  let needsFolder = false
  const entries = files.map((file) => ({ file, name: relative(path, file).split(sep).join('/') })).sort((a, b) => (a.name < b.name ? -1 : 1))
  for (const { file, name } of entries) {
    const bytes = readFileSync(file)
    const executable = (lstatSync(file).mode & 0o100) !== 0
    hash.update(`${JSON.stringify([name, executable, bytes.length])}\n`).update(bytes)
    needsFolder ||= bytes.includes(FOLDER_VARIABLE)
  }
  return { sha256: hash.digest('hex'), needsFolder }
}

export function hashAt(path: string): string | undefined {
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return undefined
  const files = measure(path)
  return 'sha256' in files ? files.sha256 : ''
}
