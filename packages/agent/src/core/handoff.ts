import { isAbsolute } from 'node:path'
import type { CommandArgs, HandoffReceipt, HandoffState } from '@scherff/protocol'
import { checkTarget, checkoutTarget, gitState, pushWip, wipNeeded } from '../git/handoff-git'
import type { ModelChoice } from '../accounts/accounts'
import { accountModel } from '../connections/session-model'
import { validSessionId } from '../git/remote'
import { TransferBuffer, placeTranscript, rewriteTranscript } from '../git/transcript-transfer'
import { lastModel } from '../transcript/context'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import type { CoreContext } from './context'
import type { AgentHandoffDeps, Receipt } from './deps'
import type { CwdGuard } from './guard'

export class HandoffService {
  private readonly transfers = new TransferBuffer()

  constructor(
    private readonly ctx: CoreContext,
    private readonly guard: CwdGuard,
  ) {}

  async prepare(args: CommandArgs<'handoffPrepare'>): Promise<HandoffState> {
    const h = this.deps('handoffPrepare', args.sessionId)
    const live = this.ctx.deps.sessions().find((s) => s.sessionId === args.sessionId && s.connected && s.status !== 'ended')
    const cwd = live?.cwd ?? this.ctx.deps.storedCwd(args.sessionId)
    if (cwd === undefined) throw new AgentFailure('unknown_session', { session: args.sessionId })
    const state = await gitState(h.git, cwd)
    const untracked = args.untracked === true
    if (args.wip !== true || !state.repo || !wipNeeded(state, untracked)) return state
    const wip = await pushWip(h.git, cwd, args.sessionId, state, untracked)
    return { ...state, wipSha: wip.sha, wipRef: wip.ref }
  }

  async receive(args: CommandArgs<'handoffReceive'>): Promise<HandoffReceipt> {
    const h = this.deps('handoffReceive', args.sessionId)
    if (!isAbsolute(args.targetPath)) throw new AgentFailure('invalid_command', { field: 'targetPath' })
    this.guard.allowCwd(args.targetPath)
    if (args.lines) {
      if (args.transferId === undefined) throw new AgentFailure('handoff_no_transfer')
      return { received: this.transfers.add(args.transferId, args.sessionId, args.lines) }
    }
    if (args.check === true) {
      await checkTarget(h.git, args.targetPath, args.git)
      return {}
    }
    this.guard.refuseOpen(args.sessionId)
    const lines = args.transferId === undefined ? undefined : this.transfers.take(args.transferId, args.sessionId)
    if (!lines) throw new AgentFailure('handoff_no_transfer')
    const model = await accountModel(this.ctx.deps, args.accountId, () => lastModel(lines))
    const git = await checkoutTarget(h.git, args.targetPath, args.git)
    const rewritten = rewriteTranscript(lines, args.targetPath)
    const placed = placeTranscript(h.configDir(args.accountId), args.targetPath, args.sessionId, rewritten.lines, this.ctx.clock.now())
    await this.resume(args, git, model)
    if (args.accountId !== undefined) this.ctx.deps.setAccountForSession(args.sessionId, args.accountId)
    const out: HandoffReceipt = { dropped: rewritten.dropped }
    if (placed.backup !== undefined) out.backup = placed.backup
    if (git) out.git = git
    return out
  }

  private async resume(args: CommandArgs<'handoffReceive'>, git: Receipt | undefined, model: ModelChoice | undefined): Promise<void> {
    try {
      await this.ctx.deps.launcher.resume(args.targetPath, args.sessionId, args.accountId, args.name, model)
    } catch (e) {
      const params =
        git === undefined ? undefined : { ...(git.branch === undefined ? {} : { branch: git.branch }), sha: git.sha, detached: git.detached ? 1 : 0 }
      throw new AgentFailure('handoff_resume_failed', params, errorMessage(e), { cause: e })
    }
  }

  private deps(command: string, sessionId: string): AgentHandoffDeps {
    const h = this.ctx.deps.handoff
    if (!h) throw new AgentFailure('not_implemented', { command })
    if (!validSessionId(sessionId)) throw new AgentFailure('invalid_command', { field: 'sessionId' })
    return h
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : errorText(e)
}
