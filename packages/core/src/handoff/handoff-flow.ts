import type { GitTarget, MachineFavorite } from '@scherff/protocol'
import { wipNeeded } from '@scherff/protocol'
import type { HandoffMode, Ulid } from '@scherff/sdk'
import { noticeBlock } from '../control/chat'
import { isRefusal, target } from '../control/common'
import { liveSession, OK, refuse } from '../input/common'
import type { ActionHandler, Refusal } from '../input/common'
import { DEFAULT_PROVIDER } from '../providers'
import type { HubSession } from '../sessions/directory'
import { resumeName } from '../sessions/titles'
import { connectionRefusal } from './connection-refusal'
import { offer, pickAccount, pressFor } from './handoff-offer'
import { flush, machineName, needsChoice, plan, prepare, Progress, readCopy, receiptBlocks, receive, StepError, stepError, transfer } from './handoff-steps'
import type { HandoffDeps, HandoffRun } from './handoff-steps'

interface Source {
  id: Ulid
  provider: string
  machineId: string
  sessionId: string
  cwd: string
  name?: string
}

type LiveMode = Exclude<HandoffMode, 'offline'>

export class HandoffFlow {
  private readonly running = new Set<string>()

  constructor(private readonly deps: HandoffDeps) {}

  action(): ActionHandler<'session.handoff'> {
    return async (action) => {
      const run = await this.resolve(action.conversationId, action.target)
      if ('ok' in run) return run
      const { mode } = action
      if (mode === undefined) return offer(this.deps, run)
      if (mode === 'offline' && this.deps.links.isOnline(run.machineId)) return refuse('action_stale')
      const accounts = this.deps.links.accounts(run.target.id, run.provider)
      if (action.accountId !== undefined && !accounts.some((a) => a.id === action.accountId)) return refuse('action_stale')
      if (action.accountId === undefined && accounts.length > 1) return pickAccount(this.deps, run, mode, accounts)
      if (this.running.has(run.sessionId)) return refuse('handoff_running')
      this.running.add(run.sessionId)
      try {
        await this.execute(run, mode, action.accountId)
      } finally {
        this.running.delete(run.sessionId)
      }
      return OK
    }
  }

  private async mapping(machineId: string, cwd: string, targetId: string): Promise<{ source: MachineFavorite; target: MachineFavorite } | undefined> {
    const { favorites } = this.deps
    const source = (await favorites.of(machineId)).find((f) => f.path === cwd)
    const mapped = source && (await favorites.of(targetId)).find((f) => f.label === source.label)
    return source === undefined || mapped === undefined ? undefined : { source, target: mapped }
  }

  private async source(conversationId: string, targetId: string): Promise<Source | Refusal> {
    const conversation = await this.deps.store.conversations.get(conversationId)
    if (conversation?.kind !== 'session') return refuse('action_stale')
    const provider = conversation.provider ?? DEFAULT_PROVIDER
    const { machineId, sessionId, cwd } = conversation
    if (!this.deps.links.capabilitiesOf(machineId ?? '', provider).handoff) return refuse('not_supported', { provider })
    if (machineId === undefined || sessionId === undefined || cwd === undefined || machineId === targetId) return refuse('action_stale')
    return { id: conversation.id, provider, machineId, sessionId, cwd, ...resumeName(conversation) }
  }

  private async resolve(conversationId: string, targetId: string): Promise<HandoffRun | Refusal> {
    const { directory, links } = this.deps
    const source = await this.source(conversationId, targetId)
    if ('ok' in source) return source
    const { id, provider, machineId, sessionId, cwd, name } = source
    const machine = await target(this.deps, targetId)
    if (isRefusal(machine)) return machine
    if (this.running.has(sessionId)) return refuse('handoff_running')
    const mapped = await this.mapping(machineId, cwd, machine.id)
    if (mapped === undefined) return refuse('handoff_noMapping')
    const live = liveSession(directory, id)
    if (live !== undefined && live.status !== 'idle') return refuse('session_busy')
    const known = directory.byConversation(id) ?? (links.isOnline(machineId) ? undefined : await directory.find(sessionId))
    return {
      conversationId: id,
      provider,
      sessionId,
      machineId,
      cwd,
      target: machine,
      sourceFavorite: mapped.source,
      targetFavorite: mapped.target,
      branch: known?.branch,
      ...(name === undefined ? {} : { name }),
      stopped: false,
    }
  }

  private async execute(run: HandoffRun, mode: HandoffMode, accountId: string | undefined): Promise<void> {
    const { deps } = this
    const progress = new Progress(deps.records, run.conversationId, deps.log('handoff'))
    const targetName = await machineName(deps, run.target.id)
    await progress.add('handoff_started', { source: await machineName(deps, run.machineId), target: targetName })
    try {
      const git = mode === 'offline' ? await this.offline(run, accountId, progress) : await this.live(run, mode, accountId, progress)
      if (git === undefined) return
      await progress.add('handoff_transferring')
      const lines = await readCopy(deps, run.machineId, run.sessionId)
      if (lines === undefined) throw new StepError('transfer', 'handoff_noCopy')
      const base = { sessionId: run.sessionId, targetPath: run.targetFavorite.path, ...(run.name === undefined ? {} : { name: run.name }) }
      const transferId = await transfer(deps, run.target.id, base, lines)
      await progress.add('handoff_resuming')
      const reply = await receive(deps, run.target.id, { ...base, git, transferId, ...(accountId === undefined ? {} : { accountId }) }, 'resume')
      const branch = reply.git !== undefined && !reply.git.detached ? reply.git.branch : undefined
      await deps.directory.markHandedOff(run.sessionId, run.target.id, base.targetPath, branch)
      deps.refresh()
      await deps.records.createMessage({
        conversationId: run.conversationId,
        author: { kind: 'system' },
        blocks: receiptBlocks(targetName, git, reply, run.wipRef),
        notify: false,
      })
    } catch (e) {
      await progress.fail(stepError(deps, 'resume', e), run.stopped ? 'handoff_sourceStopped' : 'handoff_untouched')
    }
  }

  private async requireModel(run: HandoffRun, accountId: string | undefined): Promise<void> {
    const account = this.deps.links.accounts(run.target.id, run.provider).find((a) => a.id === accountId)
    const unfit = await connectionRefusal(this.deps.transcripts, account, run.machineId, run.sessionId)
    if (unfit !== undefined) throw new StepError('check', unfit.code, unfit.params)
  }

  private async offline(run: HandoffRun, accountId: string | undefined, progress: Progress): Promise<GitTarget> {
    await this.requireModel(run, accountId)
    let git: GitTarget = {}
    if (run.branch === undefined) await progress.add('handoff_unknownBranch')
    else git = run.sourceFavorite.repo === undefined ? { branch: run.branch } : { branch: run.branch, remoteUrl: run.sourceFavorite.repo }
    await progress.add('handoff_checking')
    await this.check(run, git)
    return git
  }

  private check(run: HandoffRun, git: GitTarget): Promise<unknown> {
    return receive(this.deps, run.target.id, { sessionId: run.sessionId, targetPath: run.targetFavorite.path, git, check: true }, 'check')
  }

  private async live(run: HandoffRun, mode: LiveMode, accountId: string | undefined, progress: Progress): Promise<GitTarget | undefined> {
    const { deps } = this
    const { machineId, sessionId } = run
    if (!deps.links.isOnline(machineId)) throw new StepError('prepare', 'handoff_sourceGone')
    await progress.add('handoff_flushing')
    await flush(deps, machineId, sessionId)
    await this.requireModel(run, accountId)
    const state = await prepare(deps, machineId, sessionId)
    if (mode === 'confirm' && needsChoice(state)) throw new StepError('prepare', 'handoff_changedSince')
    let git = plan(mode, state)
    await progress.add('handoff_checking')
    await this.check(run, git)
    const current = deps.directory.sessionsOf(machineId).find((o) => o.sessionId === sessionId && o.connected && o.status !== 'ended')
    if (current !== undefined && !(await this.hosted(run, current, mode, accountId, progress))) return undefined
    if ((mode === 'wip' || mode === 'wipUntracked') && state.repo && wipNeeded(state, mode === 'wipUntracked')) {
      git = await this.pushWip(run, mode, progress)
    }
    if (current !== undefined) await this.stop(run, current, progress)
    return git
  }

  private async hosted(run: HandoffRun, current: HubSession, mode: LiveMode, accountId: string | undefined, progress: Progress): Promise<boolean> {
    const { deps } = this
    let hosted: boolean
    try {
      hosted = (await deps.links.command(run.machineId, 'isHosted', current.pid === undefined ? { tag: current.tag } : { tag: current.tag, pid: current.pid }))
        .hosted
    } catch (e) {
      throw stepError(deps, 'stop', e)
    }
    if (!hosted) {
      await progress.add('handoff_untouched')
      const button = pressFor(deps, run)(mode, { code: 'handoff_button', params: { name: await machineName(deps, run.target.id) } }, accountId)
      await deps.records.createMessage({
        conversationId: run.conversationId,
        author: { kind: 'system' },
        blocks: [noticeBlock('close_in_terminal')],
        actions: [[button]],
        notify: false,
      })
      return false
    }
    if (current.status !== 'idle') throw new StepError('stop', 'session_busy')
    return true
  }

  private async pushWip(run: HandoffRun, mode: LiveMode, progress: Progress): Promise<GitTarget> {
    const { deps } = this
    await progress.add('handoff_pushingWip')
    const pushed = await prepare(deps, run.machineId, run.sessionId, { untracked: mode === 'wipUntracked' })
    let git: GitTarget
    if (pushed.repo && pushed.wipSha !== undefined && pushed.wipRef !== undefined) {
      git = { sha: pushed.wipSha, wip: true, ...(pushed.remoteUrl === undefined ? {} : { remoteUrl: pushed.remoteUrl }) }
      run.wipRef = pushed.wipRef
      await progress.add('handoff_wipPushed', { ref: pushed.wipRef })
    } else git = plan('confirm', pushed)
    await progress.add('handoff_checking')
    await this.check(run, git)
    return git
  }

  private async stop(run: HandoffRun, current: HubSession, progress: Progress): Promise<void> {
    const { deps } = this
    await progress.add('handoff_stopping')
    try {
      await deps.links.command(run.machineId, 'stop', { tag: current.tag })
      await deps.gone.wait(current.key, deps.directory.get(current.key)?.connected === true)
    } catch (e) {
      deps.log('handoff')(e)
      throw new StepError('stop', 'stop_failed')
    }
    run.stopped = true
    await progress.add('handoff_stopped')
    await flush(deps, run.machineId, run.sessionId)
  }
}
