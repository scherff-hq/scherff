import { errorText } from '../../util/exec'
import { fingerprint } from '../fingerprint'
import type { Manifest } from '../manifest'
import type { ToolkitImported, ToolkitState } from '@scherff/protocol'
import type { DesiredEntry, EntryResult, ForeignEntry, ManifestRecord, ProviderId } from '../types'

type Verdict = 'create' | 'update' | 'keep' | 'clash' | 'changed' | 'missing' | 'error'

export interface PlannedEntry {
  name: string
  verdict: Verdict
  value?: Record<string, unknown>
  sha?: string
  detail?: string
}

function decide(current: unknown, record: ManifestRecord | undefined, wanted: string): Verdict {
  if (current === undefined) return record === undefined ? 'create' : 'missing'
  if (record === undefined) return 'clash'
  if (fingerprint(current) !== record.sha256) return 'changed'
  return record.sha256 === wanted ? 'keep' : 'update'
}

export function planEntries(
  file: string,
  desired: readonly DesiredEntry[],
  servers: Record<string, unknown>,
  manifest: Manifest,
  valueFor: (entry: DesiredEntry) => Record<string, unknown>,
  clashing: (name: string) => boolean = () => false,
): PlannedEntry[] {
  return desired.map((entry) => {
    try {
      const value = valueFor(entry)
      const sha = fingerprint(value)
      const verdict = clashing(entry.name) ? 'clash' : decide(servers[entry.name], manifest.find(file, entry.name), sha)
      return { name: entry.name, verdict, value, sha }
    } catch (e) {
      return { name: entry.name, verdict: 'error', detail: errorText(e) }
    }
  })
}

export function resultOf(planned: PlannedEntry): EntryResult {
  if (planned.verdict === 'create' || planned.verdict === 'update' || planned.verdict === 'keep') return { name: planned.name, state: 'written' }
  const state: ToolkitState = planned.verdict
  return planned.detail === undefined ? { name: planned.name, state } : { name: planned.name, state, detail: planned.detail }
}

export function failed(name: string, e: unknown): EntryResult {
  return { name, state: 'error', detail: errorText(e) }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export function foreignEntries(provider: ProviderId, accountId: string, file: string, servers: Record<string, unknown>, manifest: Manifest): ForeignEntry[] {
  const found: ForeignEntry[] = []
  for (const [name, raw] of Object.entries(servers)) {
    const record = manifest.find(file, name)
    if (record?.sha256 === fingerprint(raw)) continue
    const value = asRecord(raw)
    const url = [value.url, value.httpUrl, value.serverUrl].find((item): item is string => typeof item === 'string')
    const headerNames = Object.keys(asRecord(value.headers ?? value.http_headers))
    if (url !== undefined) found.push({ provider, accountId, name, kind: 'remote', url, headerNames })
    else if (typeof value.command === 'string') found.push({ provider, accountId, name, kind: 'stdio', command: value.command, headerNames })
  }
  return found
}

function strings(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(asRecord(value))) if (typeof item === 'string') out[key] = item
  return out
}

export function importedFrom(raw: unknown): ToolkitImported | undefined {
  const value = asRecord(raw)
  const url = [value.url, value.httpUrl, value.serverUrl].find((item): item is string => typeof item === 'string')
  if (url !== undefined) return { kind: 'remote', upstreamUrl: url, headers: strings(value.headers ?? value.http_headers) }
  if (typeof value.command !== 'string') return undefined
  const args = Array.isArray(value.args) ? value.args.filter((item): item is string => typeof item === 'string') : []
  return { kind: 'stdio', command: value.command, args, env: strings(value.env) }
}

export type Removal = 'owned' | 'unknown' | 'gone' | 'changed'

export function removable(file: string, name: string, current: unknown, manifest: Manifest): Removal {
  const record = manifest.find(file, name)
  if (record === undefined) return 'unknown'
  if (current === undefined) return 'gone'
  return fingerprint(current) === record.sha256 ? 'owned' : 'changed'
}

export function finishRemoval(file: string, name: string, removal: Removal, manifest: Manifest): EntryResult {
  if (removal === 'changed') return { name, state: 'changed' }
  if (removal === 'unknown') return { name, state: 'missing' }
  manifest.delete(file, name)
  return removal === 'gone' ? { name, state: 'missing' } : { name, state: 'written' }
}
