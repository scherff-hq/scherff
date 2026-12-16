import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../util/fs'
import { fingerprint } from '../fingerprint'
import type { Manifest } from '../manifest'
import type { DesiredEntry, EntryResult, ForeignEntry, ToolkitContext, ToolkitWriter } from '../types'
import { bearerHeaders, holdsToken, stdioLaunch } from './json-file'
import { asRecord, failed, finishRemoval, foreignEntries, planEntries, removable, resultOf, type PlannedEntry } from './plan'

const BEGIN = '# scherff-toolkit begin'
const END = '# scherff-toolkit end'
const TABLE_HEADER = /^\s*\[/
const SERVER_TABLE = /^\s*\[\[?\s*mcp_servers\s*\.\s*("(?:[^"\\]|\\.)*"|[A-Za-z0-9_-]+)/

interface Chunk {
  name: string | undefined
  text: string
}

interface Split {
  before: string[]
  chunks: Chunk[]
  after: string[]
  found: boolean
}

const bareKey = (name: string): string => (/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name))

function tableName(line: string): string | undefined {
  const found = SERVER_TABLE.exec(line)?.[1]
  if (found === undefined) return undefined
  return found.startsWith('"') ? (JSON.parse(found) as string) : found
}

function chunksOf(lines: string[]): Chunk[] {
  const chunks: { name: string | undefined; lines: string[] }[] = []
  for (const line of lines) {
    if (TABLE_HEADER.test(line)) {
      const name = tableName(line)
      const last = chunks.at(-1)
      if (last !== undefined && name !== undefined && last.name === name) last.lines.push(line)
      else chunks.push({ name, lines: [line] })
    } else chunks.at(-1)?.lines.push(line)
  }
  return chunks.map((chunk) => ({ name: chunk.name, text: chunk.lines.join('\n').trimEnd() }))
}

function split(text: string): Split {
  const lines = text.split('\n')
  const begin = lines.findIndex((line) => line.trim() === BEGIN)
  if (begin === -1) return { before: lines, chunks: [], after: [], found: false }
  const end = lines.findIndex((line, index) => index > begin && line.trim() === END)
  if (end === -1) throw new Error(`${BEGIN} has no matching end marker`)
  return { before: lines.slice(0, begin), chunks: chunksOf(lines.slice(begin + 1, end)), after: lines.slice(end + 1), found: true }
}

function join_(parts: Split): string {
  const block = parts.chunks.length === 0 ? [] : [BEGIN, ...parts.chunks.flatMap((chunk, index) => (index === 0 ? [chunk.text] : ['', chunk.text])), END]
  if (!parts.found) {
    const base = parts.before.join('\n').trimEnd()
    return block.length === 0 ? parts.before.join('\n') : `${base}${base === '' ? '' : '\n\n'}${block.join('\n')}\n`
  }
  return [...parts.before, ...block, ...parts.after].join('\n')
}

function render(name: string, value: Record<string, unknown>): string {
  const lines = [`[mcp_servers.${bareKey(name)}]`]
  for (const [key, item] of Object.entries(value)) {
    if (key === 'http_headers') {
      const pairs = Object.entries(item as Record<string, string>).map(([header, content]) => `${bareKey(header)} = ${JSON.stringify(content)}`)
      lines.push(`http_headers = { ${pairs.join(', ')} }`)
    } else lines.push(`${key} = ${JSON.stringify(item)}`)
  }
  return lines.join('\n')
}

function dropTables(text: string, name: string): string {
  const kept: string[] = []
  let skipping = false
  for (const line of text.split('\n')) {
    if (TABLE_HEADER.test(line)) skipping = tableName(line) === name
    else if (line.trim() === BEGIN || line.trim() === END) skipping = false
    if (!skipping) kept.push(line)
  }
  return kept.join('\n')
}

function serversOf(text: string): Record<string, unknown> {
  const parsed = Bun.TOML.parse(text) as { mcp_servers?: Record<string, unknown> }
  return parsed.mcp_servers ?? {}
}

export class CodexWriter implements ToolkitWriter {
  readonly provider = 'codex' as const
  readonly accountId = 'default'
  readonly file: string

  constructor(
    private readonly ctx: ToolkitContext,
    private readonly dir: string,
  ) {
    this.file = join(dir, 'config.toml')
  }

  available(): boolean {
    return existsSync(this.dir)
  }

  private text(): string {
    return existsSync(this.file) ? readFileSync(this.file, 'utf8') : ''
  }

  private blockServers(parts: Split): Record<string, unknown> {
    return parts.chunks.length === 0 ? {} : serversOf(parts.chunks.map((chunk) => chunk.text).join('\n'))
  }

  check(entry: DesiredEntry): void {
    this.valueFor(entry)
  }

  private valueFor(entry: DesiredEntry): Record<string, unknown> {
    if (entry.kind === 'remote') return { url: entry.url, http_headers: bearerHeaders(this.ctx) }
    return stdioLaunch(this.ctx, entry.name)
  }

  private commit(original: string, next: string, expected: Map<string, string>, secret = false): void {
    const servers = serversOf(next)
    for (const [name, sha] of expected) if (fingerprint(servers[name]) !== sha) throw new Error(`${name} did not parse back to what was written`)
    if (this.text() !== original) throw new Error(`${this.file} changed while it was being written`)
    const existed = existsSync(this.file)
    writeFileAtomic(this.file, next, existed && !secret ? statSync(this.file).mode & 0o777 : 0o600)
    if (!existed) chmodSync(this.file, 0o600)
  }

  scan(manifest: Manifest): Promise<ForeignEntry[]> {
    return Promise.resolve(foreignEntries('codex', this.accountId, this.file, serversOf(this.text()), manifest))
  }

  apply(desired: readonly DesiredEntry[], manifest: Manifest): Promise<EntryResult[]> {
    return Promise.resolve(this.applySync(desired, manifest))
  }

  private applySync(desired: readonly DesiredEntry[], manifest: Manifest): EntryResult[] {
    let original: string
    let parts: Split
    let plan: PlannedEntry[]
    try {
      original = this.text()
      const all = serversOf(original)
      parts = split(original)
      const inBlock = this.blockServers(parts)
      plan = planEntries(
        this.file,
        desired,
        inBlock,
        manifest,
        (entry) => this.valueFor(entry),
        (name) => inBlock[name] === undefined && all[name] !== undefined,
      )
    } catch (e) {
      return desired.map((entry) => failed(entry.name, e))
    }
    const expected = new Map<string, string>()
    for (const item of plan) {
      if (item.value === undefined || (item.verdict !== 'create' && item.verdict !== 'update') || item.sha === undefined) continue
      const text = render(item.name, item.value)
      const index = parts.chunks.findIndex((chunk) => chunk.name === item.name)
      if (index === -1) parts.chunks.push({ name: item.name, text })
      else parts.chunks[index] = { name: item.name, text }
      expected.set(item.name, item.sha)
    }
    if (expected.size === 0) return plan.map(resultOf)
    try {
      this.commit(
        original,
        join_(parts),
        expected,
        plan.some((item) => item.value !== undefined && expected.has(item.name) && holdsToken(this.ctx, item.value)),
      )
    } catch (e) {
      return plan.map((item) => (expected.has(item.name) ? failed(item.name, e) : resultOf(item)))
    }
    for (const [name, sha] of expected) manifest.set(this.file, name, sha)
    if (plan.some((item) => item.value !== undefined && expected.has(item.name) && holdsToken(this.ctx, item.value))) chmodSync(this.file, 0o600)
    return plan.map(resultOf)
  }

  read(name: string): Promise<Record<string, unknown> | undefined> {
    const raw = serversOf(this.text())[name]
    return Promise.resolve(raw === undefined ? undefined : asRecord(raw))
  }

  removeForeign(name: string): Promise<() => Promise<void>> {
    const original = this.text()
    const next = dropTables(original, name)
    if (serversOf(next)[name] !== undefined) throw new Error(`${name} could not be removed from ${this.file}`)
    this.commit(original, next, new Map())
    return Promise.resolve(() => {
      if (this.text() !== next) return Promise.reject(new Error(`${this.file} changed after ${name} was taken out`))
      this.commit(next, original, new Map())
      return Promise.resolve()
    })
  }

  remove(name: string, manifest: Manifest): Promise<EntryResult> {
    try {
      const original = this.text()
      const parts = split(original)
      const removal = removable(this.file, name, this.blockServers(parts)[name], manifest)
      if (removal === 'owned') {
        const next = { ...parts, chunks: parts.chunks.filter((chunk) => chunk.name !== name) }
        this.commit(original, join_(next), new Map())
      }
      return Promise.resolve(finishRemoval(this.file, name, removal, manifest))
    } catch (e) {
      return Promise.resolve(failed(name, e))
    }
  }
}
