import type { ToolkitEntry, ToolkitRemote } from '@scherff/protocol'
import type { ToolkitCheck } from '@scherff/sdk'
import { probeServer } from './probe'
import type { ToolkitSecrets } from './secrets'
import { upstreamAllowed } from './toolkit-store'

export interface ToolkitChecksDeps {
  secrets: ToolkitSecrets
  now: () => number
  changed: () => void
  failure: (error: unknown) => void
  allowLoopbackHttp: boolean
  fetch?: typeof fetch
}

export class ToolkitChecks {
  private readonly results = new Map<string, ToolkitCheck>()
  private readonly turns = new Map<string, symbol>()

  constructor(private readonly deps: ToolkitChecksDeps) {}

  of(id: string): ToolkitCheck | undefined {
    return this.results.get(id)
  }

  forget(id: string): void {
    this.results.delete(id)
    this.turns.delete(id)
  }

  async start(entry: ToolkitEntry): Promise<void> {
    this.forget(entry.id)
    const turn = Symbol(entry.id)
    this.turns.set(entry.id, turn)
    const headers = entry.kind === 'remote' ? await this.headersOf(entry) : undefined
    if (entry.kind !== 'remote' || headers === undefined || this.turns.get(entry.id) !== turn) return
    this.results.set(entry.id, { state: 'checking', at: this.deps.now() })
    this.ask(entry, headers, turn).catch(this.deps.failure)
  }

  private async headersOf(entry: ToolkitRemote): Promise<Record<string, string> | undefined> {
    if (entry.auth === 'oauth' || !upstreamAllowed(entry.upstreamUrl, this.deps.allowLoopbackHttp)) return undefined
    if (entry.auth === 'none') return {}
    const { headers } = await this.deps.secrets.get(entry.id)
    return entry.headerNames.every((name) => headers[name] !== undefined) ? headers : undefined
  }

  private async ask(entry: ToolkitRemote, headers: Record<string, string>, turn: symbol): Promise<void> {
    const { fetch, now, changed } = this.deps
    const result = await probeServer(entry.upstreamUrl, headers, fetch === undefined ? {} : { fetch })
    if (this.turns.get(entry.id) !== turn) return
    this.results.set(entry.id, { ...result, at: now() })
    changed()
  }
}
