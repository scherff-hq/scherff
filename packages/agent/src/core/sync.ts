import { isAbsolute } from 'node:path'
import { SYNC_REQUEST_TIMEOUT_MS, type CommandArgs, type LocalWork, type SyncApiReply, type SyncPrepareReply } from '@scherff/protocol'
import { KeyedQueue } from '../git/path-queue'
import { applySnapshot, localWork, pushSnapshot, refuseAssumeUnchanged, syncRef } from '../git/repo-sync'
import type { RunGit } from '../git/run-git'
import { AgentFailure } from '../util/failure'
import type { CoreContext } from './context'
import type { Receipt, SyncPick } from './deps'
import type { CwdGuard } from './guard'
import { canonical, within } from './paths'
import { backupAndApply } from './sync-backup'

interface PendingSync {
  resolve(v: SyncApiReply): void
  timer: unknown
}

export class SyncService {
  private readonly queue = new KeyedQueue()
  private readonly syncs = new Map<string, PendingSync>()
  private readonly cancelled = new Set<string>()
  private readonly pending = new Map<string, number>()

  constructor(
    private readonly ctx: CoreContext,
    private readonly guard: CwdGuard,
  ) {}

  git(command: string): RunGit {
    const handoff = this.ctx.deps.handoff
    if (!handoff) throw new AgentFailure('not_implemented', { command })
    return handoff.git
  }

  settled(path: string): Promise<void> {
    return this.queue.run(canonical(path), () => Promise.resolve())
  }

  async prepare(args: CommandArgs<'syncPrepare'>): Promise<SyncPrepareReply> {
    const git = this.git('syncPrepare')
    await this.guard.allowPrepare(args.cwd)
    const work = await localWork(git, args.cwd)
    const snapshot = await pushSnapshot(git, args.cwd, syncRef(this.ctx.deps.machineId, work.branch), work)
    return snapshot === undefined ? { work } : { work, snapshot }
  }

  apply(args: CommandArgs<'syncApply'>): Promise<{ git: Receipt; backup?: string }> {
    return this.queue.run(canonical(args.path), () => this.applyNow(args))
  }

  localWork(args: CommandArgs<'localWork'>): Promise<LocalWork> {
    const git = this.git('localWork')
    this.guard.allowTarget(args.path, args.sessionId)
    return localWork(git, args.path)
  }

  async terminalSync(cwd: string, pick?: SyncPick): Promise<SyncApiReply> {
    if (!this.ctx.deps.handoff || !isAbsolute(cwd)) return {}
    const key = canonical(cwd)
    this.pending.set(key, (this.pending.get(key) ?? 0) + 1)
    try {
      return await this.terminalSyncNow(cwd, pick)
    } finally {
      const left = (this.pending.get(key) ?? 1) - 1
      if (left > 0) this.pending.set(key, left)
      else {
        this.pending.delete(key)
        this.cancelled.delete(key)
      }
    }
  }

  async cancelTerminalSync(cwd: string): Promise<void> {
    if (!isAbsolute(cwd)) return
    const key = canonical(cwd)
    if (this.pending.has(key)) this.cancelled.add(key)
    await this.queue.run(key, () => Promise.resolve())
  }

  requestSync(cwd: string, timeoutMs = SYNC_REQUEST_TIMEOUT_MS, extra?: Partial<SyncPick> & { remote?: string }): Promise<SyncApiReply> {
    const requestId = this.ctx.newId()
    const reply = new Promise<SyncApiReply>((resolve) => {
      this.syncs.set(requestId, { resolve, timer: this.timer(requestId, cwd, timeoutMs) })
    })
    if (!this.ctx.send({ type: 'syncRequest', requestId, cwd, ...extra })) this.settle(requestId, {})
    return reply
  }

  settle(requestId: string, reply: SyncApiReply): void {
    const p = this.syncs.get(requestId)
    if (!p) return
    this.syncs.delete(requestId)
    this.ctx.clock.clearTimeout(p.timer)
    p.resolve(reply)
  }

  release(): void {
    for (const id of [...this.syncs.keys()]) this.settle(id, {})
  }

  private async terminalSyncNow(cwd: string, pick?: SyncPick): Promise<SyncApiReply> {
    const gate = await this.guard.syncsHere(cwd)
    if (!gate) return {}
    const key = canonical(cwd)
    this.guard.enterTerminal(key)
    try {
      return await this.requestSync(cwd, undefined, { ...pick, ...(gate.remote === undefined ? {} : { remote: gate.remote }) })
    } finally {
      this.guard.leaveTerminal(key)
    }
  }

  private timer(requestId: string, cwd: string, timeoutMs: number): unknown {
    return this.ctx.clock.setTimeout(() => {
      const key = canonical(cwd)
      if (!this.queue.has(key)) {
        this.settle(requestId, {})
        return
      }
      void this.queue
        .run(key, () => Promise.resolve())
        .then(() => {
          const p = this.syncs.get(requestId)
          if (p) p.timer = this.timer(requestId, cwd, timeoutMs)
        })
    }, timeoutMs)
  }

  private async applyNow(args: CommandArgs<'syncApply'>): Promise<{ git: Receipt; backup?: string }> {
    const git = this.git('syncApply')
    this.guard.allowTarget(args.path, args.sessionId)
    const check = () => {
      const real = canonical(args.path)
      if (this.cancelled.has(real)) throw new AgentFailure('sync_cancelled')
      const open = this.ctx.deps
        .sessions()
        .some((s) => s.connected && s.status !== 'ended' && (within(canonical(s.cwd), real) || within(real, canonical(s.cwd))))
      if (open) throw new AgentFailure('sync_busy')
    }
    check()
    if (args.backupFirst === true)
      return backupAndApply({ git, machineId: this.ctx.deps.machineId, now: this.ctx.clock.now(), path: args.path, target: args.target, guard: check })
    const preflight = async () => {
      await refuseAssumeUnchanged(git, args.path)
      check()
    }
    return { git: await applySnapshot(git, args.path, args.target, preflight) }
  }
}
