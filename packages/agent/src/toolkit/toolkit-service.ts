import { join } from 'node:path'
import {
  TOOLKIT_DETAIL_MAX,
  TOOLKIT_FOUND_MAX,
  TOOLKIT_STATUS_MAX,
  type HubConnection,
  type ToolkitEntry,
  type ToolkitEntryStatus,
  type ToolkitImported,
  type ToolkitSettings,
  type ToolkitStatus,
  type ToolkitTarget,
} from '@scherff/protocol'
import { writeFileAtomic } from '../util/fs'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import { applyToolkit, scanToolkit, type WriterReport } from './apply'
import { readCredential } from './credential'
import { fingerprint } from './fingerprint'
import { Manifest } from './manifest'
import { credentialPath, manifestPath } from './paths'
import { writeStdioEnv } from './stdio'
import type { DesiredEntry, EntryResult, ToolkitContext, ToolkitWriter } from './types'
import { buildWriters } from './writers'
import { importedFrom } from './writers/plan'

export interface ToolkitServiceDeps {
  scherffHome: string
  context(): ToolkitContext
  send(status: ToolkitStatus): void
  onError(e: unknown): void
  connections?: { sync(input: { connections: HubConnection[]; credential: string }): void }
}

function desiredOf(entry: ToolkitEntry, proxyBase: string): DesiredEntry | undefined {
  if (entry.kind === 'stdio') return { name: entry.name, kind: 'stdio', command: entry.command, args: entry.args }
  if (proxyBase === '') return undefined
  return { name: entry.name, kind: 'remote', url: `${proxyBase}/${entry.id}`, headers: 'machine-token' }
}

function statusesOf(list: readonly ToolkitEntry[], reports: readonly WriterReport[]): ToolkitEntryStatus[] {
  const idOf = new Map(list.map((entry) => [entry.name, entry.id]))
  return reports.flatMap((report) =>
    report.results.flatMap((result) => {
      const id = idOf.get(result.name)
      if (id === undefined) return []
      return [
        {
          id,
          provider: report.provider,
          accountId: report.accountId,
          state: result.state,
          ...(result.detail === undefined ? {} : { detail: result.detail.slice(0, TOOLKIT_DETAIL_MAX) }),
        },
      ]
    }),
  )
}

export class ToolkitService {
  private settings: ToolkitSettings | undefined
  private entries: ToolkitEntryStatus[] = []
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ToolkitServiceDeps) {}

  private readonly fail = (e: unknown): void => {
    this.deps.onError(e)
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn)
    this.chain = next.catch(() => undefined)
    return next
  }

  apply(settings: ToolkitSettings): void {
    this.enqueue(() => {
      this.settings = settings
      return this.run(settings)
    }).catch(this.fail)
  }

  accountsChanged(): void {
    if (this.settings === undefined) return
    this.enqueue(() => (this.settings === undefined ? Promise.resolve() : this.run(this.settings))).catch(this.fail)
  }

  private storeInputs(settings: ToolkitSettings): void {
    const home = this.deps.scherffHome
    if (settings.credential !== undefined) writeFileAtomic(credentialPath(home), `${settings.credential}\n`, 0o600)
    for (const entry of settings.list) if (entry.kind === 'stdio') writeStdioEnv(home, entry.name, settings.stdioEnv?.[entry.id] ?? {})
  }

  private syncConnections(settings: ToolkitSettings): void {
    const { connections } = this.deps
    const credential = readCredential(this.deps.scherffHome)
    if (connections === undefined || settings.connections === undefined || credential === undefined) return
    try {
      connections.sync({ connections: settings.connections, credential })
    } catch (e) {
      this.deps.onError(e)
    }
  }

  private async run(settings: ToolkitSettings): Promise<void> {
    this.entries = []
    try {
      this.storeInputs(settings)
      this.syncConnections(settings)
      const desired = settings.list.flatMap((entry) => desiredOf(entry, settings.proxyBase) ?? [])
      this.entries = statusesOf(settings.list, await applyToolkit(this.deps.context(), desired)).slice(0, TOOLKIT_STATUS_MAX)
    } catch (e) {
      this.deps.onError(e)
    }
    await this.publish()
  }

  private async publish(): Promise<void> {
    let found: ToolkitStatus['found'] = []
    try {
      found = (await scanToolkit(this.deps.context())).slice(0, TOOLKIT_FOUND_MAX)
    } catch (e) {
      this.deps.onError(e)
    }
    this.deps.send({ credential: readCredential(this.deps.scherffHome) !== undefined, entries: this.entries, found })
  }

  private writerFor(ctx: ToolkitContext, target: ToolkitTarget): ToolkitWriter {
    const writer = buildWriters(ctx).find(
      (candidate) => candidate.provider === target.provider && candidate.accountId === target.accountId && candidate.available(),
    )
    if (writer === undefined) throw new AgentFailure('toolkit_not_found')
    return writer
  }

  private async foreign(writer: ToolkitWriter, name: string, manifest: Manifest): Promise<Record<string, unknown>> {
    const raw = await writer.read(name)
    if (raw === undefined) throw new AgentFailure('toolkit_not_found')
    if (manifest.find(writer.file, name)?.sha256 === fingerprint(raw)) throw new AgentFailure('toolkit_not_foreign')
    return raw
  }

  importEntry(target: ToolkitTarget): Promise<ToolkitImported> {
    return this.enqueue(async () => {
      const ctx = this.deps.context()
      const writer = this.writerFor(ctx, target)
      const raw = await this.foreign(writer, target.name, Manifest.load(manifestPath(ctx.scherffHome)))
      const imported = importedFrom(raw)
      if (imported === undefined) throw new AgentFailure('toolkit_not_found')
      return imported
    })
  }

  replaceEntry(target: ToolkitTarget): Promise<{ backup: string }> {
    return this.enqueue(async () => {
      const { settings } = this
      const entry = settings?.list.find((item) => item.name === target.name)
      const desired = entry === undefined || settings === undefined ? undefined : desiredOf(entry, settings.proxyBase)
      if (settings === undefined || desired === undefined) throw new AgentFailure('toolkit_not_in_list')
      this.storeInputs(settings)
      const ctx = this.deps.context()
      const writer = this.writerFor(ctx, target)
      const manifest = Manifest.load(manifestPath(ctx.scherffHome))
      const raw = await this.foreign(writer, target.name, manifest)
      try {
        writer.check(desired)
      } catch (e) {
        throw new AgentFailure('internal', undefined, `${errorText(e)}; nothing was changed`)
      }
      const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
      const backup = join(ctx.scherffHome, 'toolkit', 'backup', `${writer.file.split('/').at(-1) ?? 'config'}-${stamp}.json`)
      writeFileAtomic(backup, JSON.stringify({ file: writer.file, name: target.name, entry: raw }, null, 2) + '\n', 0o600)
      manifest.delete(writer.file, target.name)
      const restore = await writer.removeForeign(target.name)
      let result: EntryResult | undefined
      let cause: string
      try {
        ;[result] = await writer.apply([desired], manifest)
        cause = result?.detail ?? 'the Scherff copy was not written'
      } catch (e) {
        cause = errorText(e)
      }
      if (result?.state !== 'written') {
        const outcome = await Promise.resolve()
          .then(restore)
          .then(
            () => 'the original was put back and is also kept as',
            (e: unknown) => `the original could not be put back (${errorText(e)}); it is kept as`,
          )
        throw new AgentFailure('internal', undefined, `${cause}; ${outcome} ${backup}`)
      }
      manifest.save()
      await this.run(settings)
      return { backup }
    })
  }

  forgetEntry(target: ToolkitTarget): Promise<void> {
    return this.enqueue(async () => {
      const ctx = this.deps.context()
      const writer = this.writerFor(ctx, target)
      const manifest = Manifest.load(manifestPath(ctx.scherffHome))
      const record = manifest.find(writer.file, target.name)
      const current = await writer.read(target.name)
      if (record === undefined || current === undefined || fingerprint(current) === record.sha256) throw new AgentFailure('toolkit_not_changed')
      manifest.delete(writer.file, target.name)
      manifest.save()
      const ids = new Set(this.settings?.list.filter((entry) => entry.name === target.name).map((entry) => entry.id))
      this.entries = this.entries.filter((item) => !(ids.has(item.id) && item.provider === target.provider && item.accountId === target.accountId))
      await this.publish()
    })
  }
}
