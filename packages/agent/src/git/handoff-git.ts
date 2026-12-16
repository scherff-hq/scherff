import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { GIT_NET_TIMEOUT_MS, type GitTarget, type HandoffReceipt, type HandoffState } from '@scherff/protocol'
import { AgentFailure } from '../util/failure'
import { sameRemote, wipRef } from './remote'
import { gitFailed, type GitResult, type RunGit } from './run-git'

export const MAX_UNTRACKED_NAMES = 20

export type RepoState = Extract<HandoffState, { repo: true }>

export type CheckoutTarget = GitTarget & { refs?: string[] }

const UNTRACKED_OVERWRITE = /untracked working tree files would be (overwritten|removed)/

const ok = (r: GitResult): boolean => r.code === 0

async function out(git: RunGit, cwd: string, args: string[]): Promise<string | undefined> {
  const r = await git(cwd, args)
  return ok(r) ? r.out.trim() : undefined
}

async function must(git: RunGit, cwd: string, args: string[], env?: Record<string, string>): Promise<GitResult> {
  const r = await git(cwd, args, env)
  if (!ok(r)) throw gitFailed(r, args[0] === '--no-optional-locks' ? (args[1] ?? '') : (args[0] ?? ''))
  return r
}

export async function gitState(git: RunGit, cwd: string): Promise<HandoffState> {
  if ((await out(git, cwd, ['rev-parse', '--is-inside-work-tree'])) !== 'true') return { repo: false }
  const status = await must(git, cwd, ['--no-optional-locks', 'status', '--porcelain'])
  const changes = status.out.split('\n').filter((l) => l.trim() && !l.startsWith('??')).length
  const others = await must(git, cwd, ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard'])
  const untracked = others.out.split('\n').filter((l) => l.trim())
  const head = await out(git, cwd, ['rev-parse', '--verify', '-q', 'HEAD'])
  const branch = await out(git, cwd, ['symbolic-ref', '--short', '-q', 'HEAD'])
  const remoteUrl = await out(git, cwd, ['remote', 'get-url', 'origin'])
  const contains = head === undefined ? undefined : await out(git, cwd, ['for-each-ref', '--contains', head, '--format=%(refname)', 'refs/remotes/origin'])
  const state: RepoState = {
    repo: true,
    clean: changes === 0 && untracked.length === 0,
    changes,
    untracked: untracked.slice(0, MAX_UNTRACKED_NAMES),
    untrackedCount: untracked.length,
    pushed: Boolean(contains),
  }
  if (branch) state.branch = branch
  if (head) state.head = head
  if (remoteUrl) state.remoteUrl = remoteUrl
  return state
}

export { wipNeeded } from '@scherff/protocol'

export async function trackedTree(git: RunGit, cwd: string, includeUntracked = false): Promise<string> {
  const indexPath = await out(git, cwd, ['rev-parse', '--git-path', 'index'])
  if (indexPath === undefined) throw new AgentFailure('git_failed', { command: 'rev-parse' }, 'git index not found')
  const scratch = mkdtempSync(join(tmpdir(), 'scherff-wip-'))
  try {
    const index = join(scratch, 'index')
    const source = resolve(cwd, indexPath)
    if (existsSync(source) && statSync(source).isFile()) copyFileSync(source, index)
    const env = { GIT_INDEX_FILE: index }
    await must(git, cwd, ['add', includeUntracked ? '-A' : '-u'], env)
    return (await must(git, cwd, ['write-tree'], env)).out.trim()
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export async function pushWip(git: RunGit, cwd: string, sessionId: string, state: RepoState, includeUntracked = false): Promise<{ sha: string; ref: string }> {
  const ref = wipRef(sessionId)
  let sha = state.head
  if (state.changes > 0 || (includeUntracked && state.untrackedCount > 0)) {
    const tree = await trackedTree(git, cwd, includeUntracked)
    const parent = state.head === undefined ? [] : ['-p', state.head]
    sha = (await must(git, cwd, ['commit-tree', tree, ...parent, '-m', `Scherff handoff WIP ${sessionId.slice(0, 8)}`])).out.trim()
  }
  if (sha === undefined) throw new AgentFailure('git_failed', { command: 'push' }, 'no commit to push')
  const push = await git(cwd, ['push', 'origin', `+${sha}:refs/heads/${ref}`], undefined, GIT_NET_TIMEOUT_MS)
  if (!ok(push)) throw gitFailed(push, 'push')
  return { sha, ref }
}

export async function refuseUntrackedOverwrite(git: RunGit, path: string, sha: string): Promise<void> {
  const others = await must(git, path, ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z'])
  const ignored = await must(git, path, ['--no-optional-locks', 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'])
  const local = new Set([...others.out.split('\0'), ...ignored.out.split('\0')].filter((l) => l !== ''))
  if (!local.size) return
  const dirs = [...local].filter((f) => f.endsWith('/'))
  const tree = await must(git, path, ['ls-tree', '-r', '--name-only', '-z', sha])
  const incoming = tree.out.split('\0').filter((l) => l !== '')
  const hits = incoming.filter((f) => local.has(f) || (dirs.some((d) => f.startsWith(d)) && existsSync(join(path, f))))
  if (hits.length)
    throw new AgentFailure('handoff_untracked_conflict', {
      files: hits.slice(0, MAX_UNTRACKED_NAMES).join(', '),
      more: Math.max(0, hits.length - MAX_UNTRACKED_NAMES),
    })
}

async function requireRepo(git: RunGit, path: string, target: CheckoutTarget): Promise<void> {
  const top = await out(git, path, ['rev-parse', '--show-toplevel'])
  const remote = top === undefined ? undefined : await out(git, path, ['remote', 'get-url', 'origin'])
  if (remote === undefined || (target.remoteUrl !== undefined && !sameRemote(remote, target.remoteUrl))) throw new AgentFailure('handoff_no_repo', { path })
}

async function requireCleanTree(git: RunGit, path: string): Promise<void> {
  const status = await must(git, path, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'])
  if (status.out.trim()) throw new AgentFailure('handoff_dirty_target')
}

async function fetchTarget(git: RunGit, path: string, refs: string[] | undefined): Promise<void> {
  const fetch = await git(path, refs === undefined ? ['fetch', 'origin'] : ['fetch', 'origin', '--', ...refs], undefined, GIT_NET_TIMEOUT_MS)
  if (!ok(fetch)) throw gitFailed(fetch, 'fetch', 'handoff_fetch_failed')
}

async function resolveTarget(git: RunGit, path: string, target: CheckoutTarget): Promise<string> {
  if (target.sha !== undefined) {
    if ((await out(git, path, ['rev-parse', '--verify', '-q', `${target.sha}^{commit}`])) === undefined)
      throw new AgentFailure('handoff_no_commit', { sha: target.sha.slice(0, 7) })
    return target.sha
  }
  const branch = target.branch ?? ''
  const sha = await out(git, path, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`])
  if (sha === undefined) throw new AgentFailure('handoff_no_branch', { branch })
  return sha
}

export async function checkTarget(git: RunGit, path: string, target: CheckoutTarget, opts: { allowDirty?: boolean } = {}): Promise<string | undefined> {
  if (target.refs?.length === 0) throw new AgentFailure('invalid_command', { field: 'refs' })
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new AgentFailure('handoff_no_dir', { path })
  if (target.branch === undefined && target.sha === undefined && target.wip !== true) return undefined
  await requireRepo(git, path, target)
  if (opts.allowDirty !== true) await requireCleanTree(git, path)
  if (target.branch === undefined && target.sha === undefined) return undefined
  await fetchTarget(git, path, target.refs)
  const sha = await resolveTarget(git, path, target)
  await refuseUntrackedOverwrite(git, path, sha)
  return sha
}

export async function checkoutTarget(git: RunGit, path: string, target: CheckoutTarget, checked?: string): Promise<HandoffReceipt['git']> {
  if (target.branch === undefined && target.sha === undefined) return undefined
  const sha = checked ?? (await checkTarget(git, path, target))
  if (sha === undefined) return undefined
  const run = async (args: string[]): Promise<void> => {
    const r = await git(path, args)
    if (ok(r)) return
    if (UNTRACKED_OVERWRITE.test(r.out)) throw new AgentFailure('handoff_untracked_conflict', { files: '', more: 0 }, r.out)
    throw gitFailed(r, args[0] ?? '', 'handoff_checkout_failed')
  }
  const branch = target.wip === true ? undefined : target.branch
  if (branch !== undefined) {
    const local = await out(git, path, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`])
    if (local === undefined) {
      const tip = await out(git, path, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`])
      await run(tip === sha ? ['checkout', '-b', branch, '--track', `origin/${branch}`] : ['checkout', '-b', branch, sha])
      return { branch, sha, detached: false }
    }
    if (local === sha) {
      await run(['checkout', branch])
      return { branch, sha, detached: false }
    }
    if (ok(await git(path, ['merge-base', '--is-ancestor', local, sha]))) {
      await run(['checkout', branch])
      await run(['merge', '--no-autostash', '--ff-only', sha])
      return { branch, sha, detached: false }
    }
  }
  await run(['checkout', '--detach', sha])
  return branch === undefined ? { sha, detached: true } : { branch, sha, detached: true }
}
