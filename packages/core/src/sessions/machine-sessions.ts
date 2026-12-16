import { ACTIVITY_WRITE_MS, sameRemote } from '@scherff/protocol'
import type { SessionInfo } from '@scherff/protocol'
import { omitUndefined } from '../store/db'
import type { MachineSessionRepo, StoredSession } from '../store/machine-sessions'

export interface RepoActivity {
  machineId: string
  cwd: string
  at: number
}

function merged(known: StoredSession | undefined, machineId: string, s: SessionInfo & { sessionId: string }): StoredSession {
  const prev = known?.machineId === machineId ? known : undefined
  const prior = prev?.at
  return omitUndefined({
    sessionId: s.sessionId,
    machineId,
    cwd: s.cwd,
    handedOff: prev?.handedOff === true,
    branch: s.branch ?? prev?.branch,
    remote: s.remote ?? prev?.remote,
    at: s.activeAt === undefined ? prior : Math.max(prior ?? 0, s.activeAt),
    account: s.account ?? known?.account,
  })
}

function sameEntry(a: StoredSession, b: StoredSession): boolean {
  return a.machineId === b.machineId && a.cwd === b.cwd && a.branch === b.branch && a.remote === b.remote && a.account === b.account
}

export class MachineSessions {
  private constructor(
    private readonly repo: MachineSessionRepo,
    private readonly entries: Map<string, StoredSession>,
  ) {}

  static async load(repo: MachineSessionRepo): Promise<MachineSessions> {
    const entries = new Map((await repo.list()).map((e) => [e.sessionId, e]))
    return new MachineSessions(repo, entries)
  }

  get(sessionId: string): StoredSession | undefined {
    return this.entries.get(sessionId)
  }

  owner(sessionId: string): string | undefined {
    return this.entries.get(sessionId)?.machineId
  }

  account(sessionId: string): string | undefined {
    return this.entries.get(sessionId)?.account
  }

  all(): StoredSession[] {
    return [...this.entries.values()]
  }

  async record(machineId: string, s: SessionInfo & { sessionId: string }): Promise<void> {
    const known = this.entries.get(s.sessionId)
    const next = merged(known, machineId, s)
    const prior = known?.machineId === machineId ? known.at : undefined
    const moved = next.at !== undefined && (prior === undefined || next.at - prior >= ACTIVITY_WRITE_MS)
    if (known !== undefined && sameEntry(known, next) && !moved) return
    await this.write(next)
  }

  async setAccount(sessionId: string, accountId: string): Promise<void> {
    const known = this.entries.get(sessionId)
    if (known === undefined || known.account === accountId) return
    await this.write({ ...known, account: accountId })
  }

  async handOffTo(sessionId: string, machineId: string, cwd: string, branch?: string): Promise<void> {
    const account = this.entries.get(sessionId)?.account
    await this.write({
      sessionId,
      machineId,
      cwd,
      handedOff: true,
      ...(branch === undefined ? {} : { branch }),
      ...(account === undefined ? {} : { account }),
    })
  }

  async moveTo(sessionId: string, machineId: string, cwd: string): Promise<void> {
    const account = this.entries.get(sessionId)?.account
    await this.write({ sessionId, machineId, cwd, handedOff: false, ...(account === undefined ? {} : { account }) })
  }

  repoActivity(remote: string): RepoActivity[] {
    const best = new Map<string, RepoActivity>()
    for (const e of this.entries.values()) {
      if (e.remote === undefined || e.at === undefined || !sameRemote(e.remote, remote)) continue
      const have = best.get(e.machineId)
      if (have === undefined || e.at > have.at) best.set(e.machineId, { machineId: e.machineId, cwd: e.cwd, at: e.at })
    }
    return [...best.values()].sort((a, b) => b.at - a.at)
  }

  remoteAt(machineId: string, cwd: string): string | undefined {
    let best: StoredSession | undefined
    for (const e of this.entries.values()) {
      if (e.machineId !== machineId || e.cwd !== cwd || e.remote === undefined) continue
      if (best === undefined || (e.at ?? 0) > (best.at ?? 0)) best = e
    }
    return best?.remote
  }

  private async write(entry: StoredSession): Promise<void> {
    await this.repo.save(entry)
    this.entries.set(entry.sessionId, entry)
  }
}
