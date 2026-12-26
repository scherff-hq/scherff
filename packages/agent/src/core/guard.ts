import { isAbsolute } from 'node:path'
import type { RemoteCache } from '../git/run-git'
import { sameRemote } from '../git/remote'
import { AgentFailure } from '../util/failure'
import type { CoreContext } from './context'
import { canonical, within } from './paths'

export class CwdGuard {
  private terminals = new Map<string, number>()

  constructor(
    private readonly ctx: CoreContext,
    readonly remotes: RemoteCache | undefined,
  ) {}

  enterTerminal(key: string): void {
    this.terminals.set(key, (this.terminals.get(key) ?? 0) + 1)
  }

  leaveTerminal(key: string): void {
    const left = (this.terminals.get(key) ?? 1) - 1
    if (left > 0) this.terminals.set(key, left)
    else this.terminals.delete(key)
  }

  allowCwd(cwd: string, sessionId?: string): void {
    if (!isAbsolute(cwd)) throw refused(cwd)
    const real = canonical(cwd)
    if (this.ctx.deps.favorites().some((f) => within(real, canonical(f.path)))) return
    if (sessionId !== undefined) {
      const own = this.ctx.deps.sessions().find((s) => s.sessionId === sessionId)?.cwd ?? this.ctx.deps.storedCwd(sessionId)
      if (own !== undefined && canonical(own) === real) return
    }
    if (this.isFavoriteWorktree(real)) return
    throw refused(cwd)
  }

  requireFolder(cwd: string): void {
    if (!this.ctx.deps.isFolder(cwd)) throw new AgentFailure('cwd_missing', { cwd })
  }

  async allowPrepare(cwd: string): Promise<void> {
    try {
      this.allowCwd(cwd)
    } catch (e) {
      if (await this.isRecordedRepoCwd(cwd)) return
      throw e
    }
  }

  allowTarget(path: string, sessionId: string | undefined): void {
    try {
      this.allowCwd(path, sessionId)
    } catch (e) {
      if (isAbsolute(path) && this.terminals.has(canonical(path))) return
      throw e
    }
  }

  async syncsHere(cwd: string): Promise<{ remote?: string } | undefined> {
    const favorites = this.ctx.deps.favorites()
    if (favorites.some((f) => within(canonical(cwd), canonical(f.path)))) return {}
    const repos = this.favoriteRepos()
    if (repos.length === 0 || !this.remotes) return undefined
    const remote = await this.remotes.lookup(cwd)
    return remote !== undefined && repos.some((r) => sameRemote(remote, r)) ? { remote } : undefined
  }

  refuseOpen(sessionId: string): void {
    if (this.ctx.deps.sessions().some((s) => s.sessionId === sessionId && s.connected && s.status !== 'ended'))
      throw new AgentFailure('session_open', { session: sessionId })
  }

  private favoriteRepos(): string[] {
    return this.ctx.deps.favorites().flatMap((f) => (f.repo === undefined ? [] : [f.repo]))
  }

  private isFavoriteWorktree(real: string): boolean {
    const repos = this.favoriteRepos()
    if (repos.length === 0 || !this.remotes) return false
    for (const s of this.ctx.deps.sessions()) {
      if (!s.connected || s.status === 'ended' || canonical(s.cwd) !== real) continue
      const remote = this.remotes.peek(s.cwd)
      if (remote !== undefined && repos.some((r) => sameRemote(remote, r))) return true
    }
    return false
  }

  private async isRecordedRepoCwd(cwd: string): Promise<boolean> {
    const repos = this.favoriteRepos()
    if (repos.length === 0 || !this.remotes || !isAbsolute(cwd)) return false
    const real = canonical(cwd)
    const known = [...this.ctx.deps.sessions().map((s) => s.cwd), ...(this.ctx.deps.storedCwds?.() ?? [])].find((c) => canonical(c) === real)
    if (known === undefined) return false
    const remote = await this.remotes.lookup(known)
    return remote !== undefined && repos.some((r) => sameRemote(remote, r))
  }
}

function refused(cwd: string): AgentFailure {
  return new AgentFailure('cwd_refused', { cwd })
}
