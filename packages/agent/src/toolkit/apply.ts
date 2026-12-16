import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeBin } from '../accounts/accounts'
import { scherffHome } from '../config/home'
import { runCommand } from '../util/exec'
import { readCredential } from './credential'
import { Manifest } from './manifest'
import { manifestPath } from './paths'
import { pruneStdio, writeStdioSpec } from './stdio'
import type { DesiredEntry, EntryResult, ForeignEntry, ToolkitContext, ToolkitWriter } from './types'
import { buildWriters } from './writers'

const CLI_TIMEOUT_MS = 20_000

export interface WriterReport {
  provider: ToolkitWriter['provider']
  accountId: string
  file: string
  results: EntryResult[]
}

export function toolkitContext(overrides: Partial<ToolkitContext> = {}): ToolkitContext {
  const home = overrides.home ?? homedir()
  const agentHome = overrides.scherffHome ?? scherffHome()
  return {
    home,
    scherffHome: agentHome,
    exec: runCommand,
    env: process.env,
    bun: process.execPath,
    binDir: join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin'),
    claudeBin: claudeBin(agentHome, home),
    token: readCredential(agentHome),
    timeoutMs: CLI_TIMEOUT_MS,
    ...overrides,
  }
}

export async function applyToolkit(ctx: ToolkitContext, desired: readonly DesiredEntry[]): Promise<WriterReport[]> {
  const manifest = Manifest.load(manifestPath(ctx.scherffHome))
  for (const entry of desired) if (entry.kind === 'stdio') writeStdioSpec(ctx.scherffHome, entry)
  pruneStdio(
    ctx.scherffHome,
    desired.map((entry) => entry.name),
  )
  const wanted = new Set(desired.map((entry) => entry.name))
  const reports: WriterReport[] = []
  for (const writer of buildWriters(ctx).filter((candidate) => candidate.available())) {
    const results = await writer.apply(desired, manifest)
    for (const record of manifest.forFile(writer.file).filter((item) => !wanted.has(item.name))) results.push(await writer.remove(record.name, manifest))
    manifest.save()
    reports.push({ provider: writer.provider, accountId: writer.accountId, file: writer.file, results })
  }
  return reports
}

export async function scanToolkit(ctx: ToolkitContext): Promise<ForeignEntry[]> {
  const manifest = Manifest.load(manifestPath(ctx.scherffHome))
  const found: ForeignEntry[] = []
  for (const writer of buildWriters(ctx).filter((candidate) => candidate.available())) found.push(...(await writer.scan(manifest)))
  return found
}
