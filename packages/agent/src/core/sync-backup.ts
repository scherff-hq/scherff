import type { HandoffReceipt } from '@scherff/protocol'
import { checkTarget, checkoutTarget, trackedTree, type CheckoutTarget } from '../git/handoff-git'
import { backupRef, localWork, pushSnapshot, refuseAssumeUnchanged, refusePartialStaging, restoreLocal, stashBackup } from '../git/repo-sync'
import { gitFailed, type RunGit } from '../git/run-git'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import type { Receipt } from './deps'

export interface BackupRun {
  git: RunGit
  machineId: string
  now: number
  path: string
  target: CheckoutTarget
  guard(): void
}

function withBackup(e: unknown, backup: string | undefined): AgentFailure {
  const failure = e instanceof AgentFailure ? e : new AgentFailure('internal', undefined, errorText(e))
  if (backup === undefined) return failure
  return new AgentFailure(failure.code, { ...failure.params, backup }, failure.detail, { cause: failure })
}

export async function backupAndApply(run: BackupRun): Promise<{ git: Receipt; backup?: string }> {
  const { git, path, target } = run
  const sha = await checkTarget(git, path, target, { allowDirty: true })
  if (sha === undefined) throw new AgentFailure('sync_no_target')
  await refusePartialStaging(git, path)
  await refuseAssumeUnchanged(git, path)
  const work = await localWork(git, path)
  const stash = await stashBackup(git, path)
  const pushed = await pushSnapshot(git, path, backupRef(run.machineId, work.branch, run.now), work, false)
  const backup = pushed?.ref
  const fail = async (e: unknown, restore: boolean): Promise<AgentFailure> => {
    const failure = withBackup(e, backup)
    if (!restore) return failure
    const lost = await restoreLocal(git, path, work, stash).then(
      () => undefined,
      (err: unknown) => err,
    )
    if (lost === undefined) return failure
    const detail = failure.detail ?? (lost instanceof AgentFailure ? lost.detail : undefined)
    return withBackup(new AgentFailure('sync_restore_failed', { stash: stash ?? '', cause: failure.code }, detail, { cause: lost }), backup)
  }
  const head = await git(path, ['rev-parse', 'HEAD'])
  if (head.code !== 0 || head.out.trim() !== work.head || (await trackedTree(git, path)) !== work.tree)
    throw await fail(new AgentFailure('sync_work_changed'), false)
  try {
    run.guard()
  } catch (e) {
    throw await fail(e, false)
  }
  if (work.dirty > 0) {
    const reset = await git(path, ['read-tree', '--reset', '-u', 'HEAD'])
    if (reset.code !== 0) throw await fail(gitFailed(reset, 'read-tree'), true)
  }
  let applied: HandoffReceipt['git']
  try {
    applied = await checkoutTarget(git, path, target, sha)
  } catch (e) {
    throw await fail(e, true)
  }
  if (applied === undefined) throw await fail(new AgentFailure('sync_no_target'), true)
  return backup === undefined ? { git: applied } : { git: applied, backup }
}
