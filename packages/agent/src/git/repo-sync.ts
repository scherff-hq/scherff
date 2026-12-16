import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { GIT_NET_TIMEOUT_MS, WIP_PREFIX, type GitTarget, type HandoffReceipt, type LocalWork } from '@scherff/protocol'
import { AgentFailure } from '../util/failure'
import { checkTarget, checkoutTarget, gitState, trackedTree } from './handoff-git'
import { gitFailed, type RunGit } from './run-git'

const STAMP_CHARS = 14

export function syncRef(machineId: string, branch: string | undefined): string {
  return `${WIP_PREFIX}${machineId}/${branch ?? 'detached'}`
}

export function backupRef(machineId: string, branch: string | undefined, now: number): string {
  const stamp = new Date(now).toISOString().replace(/\D/g, '').slice(0, STAMP_CHARS)
  return `${WIP_PREFIX}${machineId}.backup/${branch ?? 'detached'}-${stamp}`
}

export async function localWork(git: RunGit, cwd: string): Promise<LocalWork> {
  const state = await gitState(git, cwd)
  if (!state.repo) throw new AgentFailure('handoff_no_repo', { path: cwd })
  const work: LocalWork = { dirty: state.changes, unpushed: !state.pushed, untracked: state.untrackedCount, tree: await trackedTree(git, cwd) }
  if (state.branch) work.branch = state.branch
  if (state.head) work.head = state.head
  return work
}

export async function pushSnapshot(git: RunGit, cwd: string, ref: string, work: LocalWork, force = true): Promise<{ sha: string; ref: string } | undefined> {
  if (!ref.startsWith(WIP_PREFIX) || ref.includes('..')) throw new AgentFailure('invalid_command', { field: 'ref' })
  if (work.dirty === 0 && !work.unpushed) return undefined
  let sha = work.head
  if (work.dirty > 0) {
    const tree = work.tree ?? (await trackedTree(git, cwd))
    const parent = work.head === undefined ? [] : ['-p', work.head]
    const commit = await git(cwd, ['commit-tree', tree, ...parent, '-m', `Scherff sync snapshot ${ref}`])
    if (commit.code !== 0) throw gitFailed(commit, 'commit-tree')
    sha = commit.out.trim()
  }
  if (sha === undefined) throw new AgentFailure('git_failed', { command: 'push' }, 'no commit to push')
  const push = await git(cwd, ['push', 'origin', '--', `${force ? '+' : ''}${sha}:refs/heads/${ref}`], undefined, GIT_NET_TIMEOUT_MS)
  if (push.code !== 0) throw gitFailed(push, 'push')
  return { sha, ref }
}

export async function applySnapshot(
  git: RunGit,
  path: string,
  target: GitTarget & { refs: string[] },
  before?: () => Promise<void>,
): Promise<NonNullable<HandoffReceipt['git']>> {
  const sha = await checkTarget(git, path, target)
  if (sha === undefined) throw new AgentFailure('invalid_command', { field: 'target' })
  await before?.()
  const receipt = await checkoutTarget(git, path, target, sha)
  if (receipt === undefined) throw new AgentFailure('invalid_command', { field: 'target' })
  return receipt
}

async function topLevel(git: RunGit, cwd: string): Promise<string> {
  const top = await git(cwd, ['rev-parse', '--show-toplevel'])
  if (top.code !== 0) throw new AgentFailure('handoff_no_repo', { path: cwd })
  return top.out.trim()
}

export async function refusePartialStaging(git: RunGit, cwd: string): Promise<void> {
  const root = await topLevel(git, cwd)
  const status = await git(root, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=no'])
  if (status.code !== 0) throw gitFailed(status, 'status')
  const entries = status.out.split('\0')
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] ?? ''
    if (entry.length < 4) continue
    const [x, y, file] = [entry[0], entry[1], entry.slice(3)]
    if (x === 'R' || x === 'C') i++
    if ((x !== ' ' && y !== ' ') || (x === 'D' && existsSync(join(root, file)))) throw new AgentFailure('sync_partial_staged')
  }
}

export async function refuseAssumeUnchanged(git: RunGit, cwd: string): Promise<void> {
  const root = await topLevel(git, cwd)
  const files = await git(root, ['--no-optional-locks', 'ls-files', '-v', '-z'])
  if (files.code !== 0) throw gitFailed(files, 'ls-files')
  if (files.out.split('\0').some((entry) => /^[a-z] /.test(entry))) throw new AgentFailure('sync_assume_unchanged')
}

export async function stashBackup(git: RunGit, cwd: string): Promise<string | undefined> {
  const created = await git(cwd, ['stash', 'create'])
  if (created.code !== 0) throw gitFailed(created, 'stash')
  const sha = created.out.trim()
  if (!sha) return undefined
  const stored = await git(cwd, ['stash', 'store', '-m', 'scherff sync backup', sha])
  if (stored.code !== 0) throw gitFailed(stored, 'stash')
  return sha
}

export async function restoreLocal(git: RunGit, cwd: string, work: LocalWork, stash: string | undefined): Promise<void> {
  const branch = await git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'])
  const head = await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD'])
  const moved =
    work.branch !== undefined ? branch.out.trim() !== work.branch || head.out.trim() !== work.head : branch.code === 0 || head.out.trim() !== work.head
  if (moved && work.head !== undefined) {
    const back = await git(cwd, work.branch !== undefined ? ['checkout', '-q', work.branch] : ['checkout', '-q', '--detach', work.head])
    if (back.code !== 0) throw gitFailed(back, 'checkout', 'sync_restore_failed')
  }
  if (stash === undefined) return
  const applied = await git(cwd, ['stash', 'apply', '--index', stash])
  if (applied.code !== 0) throw gitFailed(applied, 'stash', 'sync_restore_failed')
}
