import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs'
import { authorizationHeaders } from '../credential'
import { assertEntryName } from '../paths'
import { fingerprint } from '../fingerprint'
import { writeFileAtomic } from '../../util/fs'
import type { Manifest } from '../manifest'
import type { DesiredEntry, EntryResult, ForeignEntry, ProviderId, ToolkitContext, ToolkitWriter } from '../types'
import { asRecord, failed, finishRemoval, foreignEntries, planEntries, removable, resultOf } from './plan'

type Servers = Record<string, unknown>

export function stdioLaunch(ctx: ToolkitContext, name: string): { command: string; args: string[] } {
  return { command: ctx.bun, args: [`${ctx.binDir}/toolkit-exec.ts`, assertEntryName(name)] }
}

export function bearerHeaders(ctx: ToolkitContext): Record<string, string> {
  if (ctx.token === undefined) throw new Error('no machine proxy token yet')
  return authorizationHeaders(ctx.token)
}

export function holdsToken(ctx: ToolkitContext, value: Record<string, unknown>): boolean {
  return ctx.token !== undefined && JSON.stringify(value).includes(ctx.token)
}

function indentOf(raw: string): string | number {
  const found = /^\{\r?\n([ \t]+)"/.exec(raw)
  return found?.[1] ?? 2
}

function readRaw(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

function parseObject(raw: string | undefined): Record<string, unknown> {
  if (raw === undefined || raw.trim() === '') return {}
  const parsed: unknown = JSON.parse(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('config root is not an object')
  return parsed as Record<string, unknown>
}

export function rewriteJson(file: string, change: (servers: Servers) => void, secret = false): void {
  const first = readRaw(file)
  const root = parseObject(first)
  const servers: Servers = typeof root.mcpServers === 'object' && root.mcpServers !== null ? (root.mcpServers as Servers) : {}
  change(servers)
  root.mcpServers = servers
  const text = JSON.stringify(root, null, indentOf(first ?? '')) + (first === undefined || first.endsWith('\n') ? '\n' : '')
  if (readRaw(file) !== first) throw new Error(`${file} changed while it was being written`)
  writeFileAtomic(file, text, first === undefined || secret ? 0o600 : statSync(file).mode & 0o777)
  if (first === undefined) chmodSync(file, 0o600)
}

export interface JsonWriterShape {
  provider: ProviderId
  accountId: string
  file: string
  marker: string
  remote: (url: string, headers: Record<string, string>) => Record<string, unknown>
}

export class JsonMcpWriter implements ToolkitWriter {
  readonly provider: ProviderId
  readonly accountId: string
  readonly file: string

  constructor(
    protected readonly ctx: ToolkitContext,
    protected readonly shape: JsonWriterShape,
  ) {
    this.provider = shape.provider
    this.accountId = shape.accountId
    this.file = shape.file
  }

  available(): boolean {
    return existsSync(this.shape.marker)
  }

  protected valueFor(entry: DesiredEntry): Record<string, unknown> {
    if (entry.kind === 'remote') return this.shape.remote(entry.url, bearerHeaders(this.ctx))
    return stdioLaunch(this.ctx, entry.name)
  }

  check(entry: DesiredEntry): void {
    this.valueFor(entry)
  }

  protected servers(): Servers {
    const root = parseObject(readRaw(this.file))
    return typeof root.mcpServers === 'object' && root.mcpServers !== null ? (root.mcpServers as Servers) : {}
  }

  protected put(name: string, value: Record<string, unknown>): Promise<void> {
    rewriteJson(
      this.file,
      (servers) => {
        servers[name] = value
      },
      holdsToken(this.ctx, value),
    )
    return Promise.resolve()
  }

  protected drop(name: string): Promise<void> {
    rewriteJson(this.file, (servers) => {
      Reflect.deleteProperty(servers, name)
    })
    return Promise.resolve()
  }

  scan(manifest: Manifest): Promise<ForeignEntry[]> {
    return Promise.resolve(foreignEntries(this.provider, this.accountId, this.file, this.servers(), manifest))
  }

  async apply(desired: readonly DesiredEntry[], manifest: Manifest): Promise<EntryResult[]> {
    let servers: Servers
    try {
      servers = this.servers()
    } catch (e) {
      return desired.map((entry) => failed(entry.name, e))
    }
    const results: EntryResult[] = []
    for (const planned of planEntries(this.file, desired, servers, manifest, (entry) => this.valueFor(entry))) {
      if (planned.value === undefined || (planned.verdict !== 'create' && planned.verdict !== 'update')) {
        results.push(resultOf(planned))
        continue
      }
      try {
        await this.put(planned.name, planned.value)
        if (holdsToken(this.ctx, planned.value)) chmodSync(this.file, 0o600)
        const stored = this.servers()[planned.name]
        if (stored === undefined) throw new Error('the entry is missing after the write')
        manifest.set(this.file, planned.name, fingerprint(stored))
        results.push(resultOf(planned))
      } catch (e) {
        results.push(failed(planned.name, e))
      }
    }
    return results
  }

  read(name: string): Promise<Record<string, unknown> | undefined> {
    const raw = this.servers()[name]
    return Promise.resolve(raw === undefined ? undefined : asRecord(raw))
  }

  async removeForeign(name: string): Promise<() => Promise<void>> {
    const servers = this.servers()
    const raw = servers[name]
    const order = Object.keys(servers)
    await this.drop(name)
    return () => {
      if (raw !== undefined) {
        rewriteJson(this.file, (current) => {
          current[name] = asRecord(raw)
          const kept = [...order.filter((key) => key in current), ...Object.keys(current).filter((key) => !order.includes(key))]
          const entries = kept.map((key) => [key, current[key]] as const)
          for (const [key] of entries) Reflect.deleteProperty(current, key)
          for (const [key, value] of entries) current[key] = value
        })
      }
      return Promise.resolve()
    }
  }

  async remove(name: string, manifest: Manifest): Promise<EntryResult> {
    try {
      const owned = removable(this.file, name, this.servers()[name], manifest)
      if (owned === 'owned') await this.drop(name)
      return finishRemoval(this.file, name, owned, manifest)
    } catch (e) {
      return failed(name, e)
    }
  }
}
