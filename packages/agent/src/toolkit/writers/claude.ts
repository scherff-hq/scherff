import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { accountEnv, withEnv, type Account } from '../../accounts/accounts'
import { fingerprint } from '../fingerprint'
import type { DesiredEntry, ToolkitContext } from '../types'
import { JsonMcpWriter, stdioLaunch } from './json-file'

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export class ClaudeWriter extends JsonMcpWriter {
  constructor(
    ctx: ToolkitContext,
    private readonly claudeAccount: Account,
    file: string,
    marker: string,
  ) {
    super(ctx, { provider: 'claude', accountId: claudeAccount.id, file, marker, remote: () => ({}) })
  }

  override available(): boolean {
    return existsSync(this.file) || super.available()
  }

  protected override valueFor(entry: DesiredEntry): Record<string, unknown> {
    if (entry.kind === 'stdio') return { type: 'stdio', ...stdioLaunch(this.ctx, entry.name) }
    const override = this.ctx.env.SCHERFF_DIR
    const prefix = override === undefined || override === '' ? '' : `SCHERFF_DIR=${shellQuote(override)} `
    return { type: 'http', url: entry.url, headersHelper: `${prefix}${shellQuote(this.ctx.bun)} ${shellQuote(join(this.ctx.binDir, 'toolkit-header.ts'))}` }
  }

  private async cli(args: string[]): Promise<boolean> {
    try {
      const result = await this.ctx.exec([this.ctx.claudeBin, 'mcp', ...args], {
        env: withEnv(this.ctx.env, accountEnv(this.claudeAccount)),
        timeoutMs: this.ctx.timeoutMs,
        discardStderr: true,
      })
      return result.code === 0 && result.timedOut !== true
    } catch {
      return false
    }
  }

  protected override async put(name: string, value: Record<string, unknown>): Promise<void> {
    if (this.servers()[name] !== undefined) await this.cli(['remove', '-s', 'user', name])
    const added = await this.cli(['add-json', '-s', 'user', name, JSON.stringify(value)])
    const stored = this.servers()[name]
    if (added && stored !== undefined && fingerprint(stored) === fingerprint(value)) return
    await super.put(name, value)
  }

  protected override async drop(name: string): Promise<void> {
    await this.cli(['remove', '-s', 'user', name])
    if (this.servers()[name] !== undefined) await super.drop(name)
  }
}
