import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GIT_NET_TIMEOUT_MS } from '@scherff/protocol'
import {
  applySnapshot,
  backupRef,
  checkTarget,
  localWork,
  pushSnapshot,
  refuseAssumeUnchanged,
  refusePartialStaging,
  restoreLocal,
  runGit,
  stashBackup,
  syncRef,
  type RunGit,
} from '../src/index'
import { failureOf } from './support/failure'
import { allowRealGitTime, git, repos } from './support/git'
import { cleanupDirs } from './support/sessions'

afterEach(cleanupDirs)
allowRealGitTime()

describe('sync refs', () => {
  test('names the ref by machine and branch', () => {
    expect(syncRef('mac', 'main')).toBe('scherff/wip/mac/main')
    expect(syncRef('mac', 'feature/x')).toBe('scherff/wip/mac/feature/x')
    expect(syncRef('mac', undefined)).toBe('scherff/wip/mac/detached')
  })

  test('a backup ref carries the machine, branch and a timestamp and never collides with a sync ref', () => {
    const at = Date.UTC(2026, 11, 8, 10, 20, 30)
    expect(backupRef('mac', 'main', at)).toBe('scherff/wip/mac.backup/main-20261208102030')
    expect(backupRef('mac', undefined, at + 1000)).toBe('scherff/wip/mac.backup/detached-20261208102031')
    expect(backupRef('mac', 'backup', at)).not.toBe(syncRef('mac', 'backup'))
  })
})

describe('repo sync with real git repositories', () => {
  test('a tracked change is pushed to the sync ref without untracked files and the source is untouched', async () => {
    const { remote, a } = await repos()
    writeFileSync(join(a, 'one.txt'), 'one changed\n')
    writeFileSync(join(a, 'loose.txt'), 'loose\n')
    const status = await git(a, 'status', '--porcelain')
    const head = await git(a, 'rev-parse', 'HEAD')
    const work = await localWork(runGit, a)
    expect(work).toMatchObject({ dirty: 1, unpushed: false, untracked: 1, branch: 'main', head })
    const ref = syncRef('mac', work.branch)
    const pushed = await pushSnapshot(runGit, a, ref, work)
    expect(pushed?.ref).toBe('scherff/wip/mac/main')
    const sha = pushed?.sha ?? ''
    expect(await git(remote, 'rev-parse', `refs/heads/${ref}`)).toBe(sha)
    expect(await git(remote, 'rev-parse', `${sha}^`)).toBe(head)
    expect((await git(remote, 'ls-tree', '-r', '--name-only', sha)).split('\n')).toEqual(['one.txt'])
    expect(await git(remote, 'show', `${sha}:one.txt`)).toBe('one changed')
    expect(await git(a, 'status', '--porcelain')).toBe(status)
    expect(await git(a, 'rev-parse', 'HEAD')).toBe(head)
  })

  test('a clean and pushed tree has nothing to push', async () => {
    const { remote, a } = await repos()
    const work = await localWork(runGit, a)
    expect(work).toMatchObject({ dirty: 0, unpushed: false, untracked: 0 })
    expect(await pushSnapshot(runGit, a, syncRef('mac', 'main'), work)).toBeUndefined()
    expect(await git(remote, 'for-each-ref', 'refs/heads/scherff')).toBe('')
  })

  test('an unpushed commit on a clean tree is pushed as is', async () => {
    const { remote, a } = await repos()
    writeFileSync(join(a, 'two.txt'), 'two\n')
    await git(a, 'add', 'two.txt')
    await git(a, 'commit', '-q', '-m', 'second')
    const work = await localWork(runGit, a)
    expect(work).toMatchObject({ dirty: 0, unpushed: true })
    const pushed = await pushSnapshot(runGit, a, syncRef('mac', 'main'), work)
    expect(pushed?.sha).toBe(await git(a, 'rev-parse', 'HEAD'))
    expect(await git(remote, 'rev-parse', 'refs/heads/scherff/wip/mac/main')).toBe(pushed?.sha ?? '')
  })

  test('applySnapshot fetches only the given ref and lands on the detached snapshot commit', async () => {
    const { a, b } = await repos()
    await git(a, 'push', '-q', 'origin', 'HEAD:refs/heads/other')
    writeFileSync(join(a, 'one.txt'), 'one changed\n')
    const pushed = await pushSnapshot(runGit, a, syncRef('mac', 'main'), await localWork(runGit, a))
    if (pushed === undefined) throw new Error('nothing pushed')
    const receipt = await applySnapshot(runGit, b, { sha: pushed.sha, wip: true, branch: 'main', refs: [pushed.ref] })
    expect(receipt).toEqual({ sha: pushed.sha, detached: true })
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(pushed.sha)
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('one changed\n')
    expect(await git(b, 'for-each-ref', '--format=%(refname)', 'refs/remotes')).not.toContain('origin/other')
  })

  test('an untracked file colliding with the snapshot is refused and left intact', async () => {
    const { a, b } = await repos()
    writeFileSync(join(a, 'one.txt'), 'one changed\n')
    writeFileSync(join(a, 'new.txt'), 'new\n')
    await git(a, 'add', 'new.txt')
    const pushed = await pushSnapshot(runGit, a, syncRef('mac', 'main'), await localWork(runGit, a))
    if (pushed === undefined) throw new Error('nothing pushed')
    writeFileSync(join(b, 'new.txt'), 'mine\n')
    const before = await git(b, 'rev-parse', 'HEAD')
    const failure = await failureOf(applySnapshot(runGit, b, { sha: pushed.sha, wip: true, branch: 'main', refs: [pushed.ref] }))
    expect(failure.code).toBe('handoff_untracked_conflict')
    expect(readFileSync(join(b, 'new.txt'), 'utf8')).toBe('mine\n')
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(before)
  })

  test('identical tracked content gives an equal tree on two clones', async () => {
    const { a, b } = await repos()
    await git(b, 'pull', '-q', 'origin', 'main')
    writeFileSync(join(a, 'one.txt'), 'same\n')
    writeFileSync(join(b, 'one.txt'), 'same\n')
    writeFileSync(join(b, 'extra.txt'), 'untracked only here\n')
    const wa = await localWork(runGit, a)
    const wb = await localWork(runGit, b)
    expect(wa.tree).toBeDefined()
    expect(wa.tree).toBe(wb.tree)
  })

  test('pushSnapshot refuses refs outside the wip namespace and pushes nothing', async () => {
    const { remote, a } = await repos()
    writeFileSync(join(a, 'one.txt'), 'one changed\n')
    const work = await localWork(runGit, a)
    const before = await git(remote, 'for-each-ref')
    for (const ref of ['main', 'refs/heads/main', 'scherff/wip/../main', '-f', 'scherff/wipx']) {
      expect((await failureOf(pushSnapshot(runGit, a, ref, work))).code).toBe('invalid_command')
    }
    expect(await git(remote, 'for-each-ref')).toBe(before)
  })

  test('applySnapshot with an empty refs array refuses instead of fetching everything', async () => {
    const { a, b } = await repos()
    await git(a, 'push', '-q', 'origin', 'HEAD:refs/heads/other')
    const sha = await git(a, 'rev-parse', 'HEAD')
    expect((await failureOf(applySnapshot(runGit, b, { sha, wip: true, refs: [] }))).code).toBe('invalid_command')
    expect(await git(b, 'for-each-ref', '--format=%(refname)', 'refs/remotes')).not.toContain('origin/other')
  })

  test('applySnapshot runs the before hook after the checks and before the checkout', async () => {
    const { a, b } = await repos()
    writeFileSync(join(a, 'one.txt'), 'one changed\n')
    const pushed = await pushSnapshot(runGit, a, syncRef('mac', 'main'), await localWork(runGit, a))
    if (pushed === undefined) throw new Error('nothing pushed')
    const head = await git(b, 'rev-parse', 'HEAD')
    let seen = ''
    await applySnapshot(runGit, b, { sha: pushed.sha, wip: true, refs: [pushed.ref] }, async () => {
      seen = await git(b, 'rev-parse', 'HEAD')
    })
    expect(seen).toBe(head)
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(pushed.sha)
  })

  test('sync fetch and push run with the network deadline', async () => {
    const { a, b } = await repos()
    const seen: [string | undefined, number | undefined][] = []
    const spy: RunGit = (cwd, args, env, timeoutMs) => {
      seen.push([args[0], timeoutMs])
      return runGit(cwd, args, env, timeoutMs)
    }
    writeFileSync(join(a, 'one.txt'), 'changed\n')
    const pushed = await pushSnapshot(spy, a, syncRef('mac', 'main'), await localWork(spy, a))
    if (pushed === undefined) throw new Error('nothing pushed')
    await checkTarget(spy, b, { sha: pushed.sha, wip: true, refs: [pushed.ref] })
    expect(seen.filter(([c]) => c === 'push' || c === 'fetch')).toEqual([
      ['push', GIT_NET_TIMEOUT_MS],
      ['fetch', GIT_NET_TIMEOUT_MS],
    ])
    expect(GIT_NET_TIMEOUT_MS).toBe(90_000)
  })

  test('a push that hits the deadline is reported as a timeout', async () => {
    const { a } = await repos()
    writeFileSync(join(a, 'one.txt'), 'changed\n')
    const work = await localWork(runGit, a)
    const slow: RunGit = (cwd, args, env, timeoutMs) =>
      args[0] === 'push' ? Promise.resolve({ code: 124, out: '', timedOutAfterMs: timeoutMs ?? 0 }) : runGit(cwd, args, env, timeoutMs)
    const failure = await failureOf(pushSnapshot(slow, a, syncRef('mac', 'main'), work))
    expect(failure.code).toBe('git_timeout')
    expect(failure.params).toEqual({ command: 'push', seconds: 90 })
  })
})

describe('refusals before local work is touched', () => {
  test('partially staged work and an unstaged removal kept on disk are refused, plain staged or modified work is not', async () => {
    const { a } = await repos()
    await refusePartialStaging(runGit, a)
    writeFileSync(join(a, 'one.txt'), 'staged\n')
    await git(a, 'add', 'one.txt')
    await refusePartialStaging(runGit, a)
    writeFileSync(join(a, 'one.txt'), 'staged and more\n')
    expect((await failureOf(refusePartialStaging(runGit, a))).code).toBe('sync_partial_staged')
    await git(a, 'checkout', '-q', 'HEAD', '--', 'one.txt')
    await git(a, 'rm', '-q', '--cached', 'one.txt')
    expect(existsSync(join(a, 'one.txt'))).toBe(true)
    expect((await failureOf(refusePartialStaging(runGit, a))).code).toBe('sync_partial_staged')
  })

  test('an assume-unchanged file is refused', async () => {
    const { a } = await repos()
    await refuseAssumeUnchanged(runGit, a)
    await git(a, 'update-index', '--assume-unchanged', 'one.txt')
    expect((await failureOf(refuseAssumeUnchanged(runGit, a))).code).toBe('sync_assume_unchanged')
  })

  test('a folder that is not a repo is refused with its path', async () => {
    const { root } = await repos()
    const failure = await failureOf(refusePartialStaging(runGit, root))
    expect(failure.code).toBe('handoff_no_repo')
  })
})

describe('stash backup and restore', () => {
  test('a stash is kept without touching the work tree and a clean tree makes none', async () => {
    const { a } = await repos()
    expect(await stashBackup(runGit, a)).toBeUndefined()
    writeFileSync(join(a, 'one.txt'), 'edited\n')
    const stash = await stashBackup(runGit, a)
    expect(stash).toMatch(/^[0-9a-f]{40}$/)
    expect(readFileSync(join(a, 'one.txt'), 'utf8')).toBe('edited\n')
    expect(await git(a, 'stash', 'list')).toContain('scherff sync backup')
  })

  test('restoreLocal puts the branch and the local edits back after the tree was moved', async () => {
    const { a } = await repos()
    const work = await localWork(runGit, a)
    writeFileSync(join(a, 'one.txt'), 'edited\n')
    const stash = await stashBackup(runGit, a)
    await git(a, 'checkout', '-q', '--detach', 'HEAD')
    await git(a, 'checkout', '-q', '--', 'one.txt')
    await restoreLocal(runGit, a, work, stash)
    expect(await git(a, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(readFileSync(join(a, 'one.txt'), 'utf8')).toBe('edited\n')
  })

  test('a failed restore is reported as sync_restore_failed with the git output', async () => {
    const { a } = await repos()
    const work = await localWork(runGit, a)
    const failure = await failureOf(restoreLocal(runGit, a, work, '0'.repeat(40)))
    expect(failure.code).toBe('sync_restore_failed')
    expect(failure.detail).toBeDefined()
  })
})
