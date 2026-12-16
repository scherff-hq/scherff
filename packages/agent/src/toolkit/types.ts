import type { ToolkitFound, ToolkitState } from '@scherff/protocol'
import type { Exec } from '../util/exec'
import type { Manifest } from './manifest'

export type ProviderId = 'claude' | 'antigravity' | 'gemini-cli' | 'codex'

export interface RemoteEntry {
  name: string
  kind: 'remote'
  url: string
  headers: 'machine-token'
}

export interface StdioEntry {
  name: string
  kind: 'stdio'
  command: string
  args: string[]
}

export type DesiredEntry = RemoteEntry | StdioEntry

export interface ManifestRecord {
  file: string
  name: string
  sha256: string
}

export interface EntryResult {
  name: string
  state: ToolkitState
  detail?: string
}

export type ForeignEntry = ToolkitFound

export interface ToolkitContext {
  home: string
  scherffHome: string
  exec: Exec
  env: Record<string, string | undefined>
  bun: string
  binDir: string
  claudeBin: string
  token: string | undefined
  timeoutMs: number
}

export interface ToolkitWriter {
  readonly provider: ProviderId
  readonly accountId: string
  readonly file: string
  available(): boolean
  scan(manifest: Manifest): Promise<ForeignEntry[]>
  apply(desired: readonly DesiredEntry[], manifest: Manifest): Promise<EntryResult[]>
  remove(name: string, manifest: Manifest): Promise<EntryResult>
  read(name: string): Promise<Record<string, unknown> | undefined>
  check(entry: DesiredEntry): void
  removeForeign(name: string): Promise<() => Promise<void>>
}
