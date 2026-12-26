import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkTarget, checkoutTarget, gitState, pushWip, runGit } from '../src/index'
import { failureOf } from './support/failure'
import { allowRealGitTime, SID, SID8, git, repos, type RepoPair } from './support/git'
import { cleanupDirs } from './support/sessions'

afterEach(cleanupDirs)
allowRealGitTime()

async function commitAndPush(pair: RepoPair, file: string, text: string, message: string): Promise<string> {
  writeFileSync(join(pair.a, file), text)
  await git(pair.a, 'add', file)
  await git(pair.a, 'commit', '-q', '-m', message)
  await git(pair.a, 'push', '-q', 'origin', 'HEAD:main')
  return git(pair.a, 'rev-parse', 'HEAD')
}

describe('handoff with real git repositories', () => {
  test('a wip push leaves the source tree, index and branch untouched and the target checks out the same files', async () => {
    const pair = await repos()
    const { remote, a, b } = pair
    writeFileSync(join(a, 'one.txt'), 'one changed\n')
    writeFileSync(join(a, 'staged.txt'), 'staged\n')
    await git(a, 'add', 'staged.txt')
    writeFileSync(join(a, 'untracked.txt'), 'new\n')
    writeFileSync(join(a, '.gitignore'), 'secret.key\n')
    await git(a, 'add', '.gitignore')
    writeFileSync(join(a, 'secret.key'), 'never\n')
    const before = {
      status: await git(a, 'status', '--porcelain'),
      head: await git(a, 'rev-parse', 'HEAD'),
      branch: await git(a, 'symbolic-ref', '--short', 'HEAD'),
      cached: await git(a, 'diff', '--cached', '--name-only'),
    }
    const state = await gitState(runGit, a)
    expect(state).toMatchObject({
      repo: true,
      clean: false,
      changes: 3,
      untracked: ['untracked.txt'],
      untrackedCount: 1,
      branch: 'main',
      head: before.head,
      pushed: true,
    })
    if (!state.repo) throw new Error('not a repo')
    const tracked = await pushWip(runGit, a, SID, state)
    expect((await git(remote, 'ls-tree', '-r', '--name-only', tracked.sha)).split('\n').sort()).toEqual(['.gitignore', 'one.txt', 'staged.txt'])
    const wip = await pushWip(runGit, a, SID, state, true)
    expect((await git(remote, 'ls-tree', '-r', '--name-only', wip.sha)).split('\n').sort()).toEqual(['.gitignore', 'one.txt', 'staged.txt', 'untracked.txt'])
    expect(wip.ref).toBe(`scherff/wip/${SID8}`)

    expect(await git(a, 'status', '--porcelain')).toBe(before.status)
    expect(await git(a, 'rev-parse', 'HEAD')).toBe(before.head)
    expect(await git(a, 'symbolic-ref', '--short', 'HEAD')).toBe(before.branch)
    expect(await git(a, 'diff', '--cached', '--name-only')).toBe(before.cached)
    expect(await git(remote, 'rev-parse', `refs/heads/scherff/wip/${SID8}`)).toBe(wip.sha)
    expect(await git(remote, 'rev-parse', `${wip.sha}^`)).toBe(before.head)

    const result = await checkoutTarget(runGit, b, { sha: wip.sha, wip: true, remoteUrl: `file://${remote}` })
    expect(result).toEqual({ sha: wip.sha, detached: true })
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(wip.sha)
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('one changed\n')
    expect(readFileSync(join(b, 'staged.txt'), 'utf8')).toBe('staged\n')
    expect(readFileSync(join(b, 'untracked.txt'), 'utf8')).toBe('new\n')
    expect(existsSync(join(b, 'secret.key'))).toBe(false)
    expect(await git(b, 'status', '--porcelain')).toBe('')
  })

  test('a clean source moves the target branch forward without force and a dirty target is refused', async () => {
    const pair = await repos()
    const { remote, a, b } = pair
    writeFileSync(join(a, 'two.txt'), 'two\n')
    await git(a, 'add', 'two.txt')
    await git(a, 'commit', '-q', '-m', 'second')
    expect(await gitState(runGit, a)).toMatchObject({ repo: true, clean: true, pushed: false })
    await git(a, 'push', '-q', 'origin', 'HEAD:main')
    await git(a, 'fetch', '-q', 'origin')
    const state = await gitState(runGit, a)
    expect(state).toMatchObject({ repo: true, clean: true, pushed: true })
    const head = await git(a, 'rev-parse', 'HEAD')

    writeFileSync(join(b, 'one.txt'), 'local edit\n')
    expect((await failureOf(checkoutTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote }))).code).toBe('handoff_dirty_target')
    expect(existsSync(join(b, 'two.txt'))).toBe(false)
    const other = await failureOf(checkTarget(runGit, b, { branch: 'main', remoteUrl: '/elsewhere/remote.git' }))
    expect(other.code).toBe('handoff_no_repo')
    expect(other.params).toEqual({ path: b })

    await git(b, 'checkout', '-q', '--', 'one.txt')
    expect(await checkoutTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote })).toEqual({ branch: 'main', sha: head, detached: false })
    expect(await git(b, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(readFileSync(join(b, 'two.txt'), 'utf8')).toBe('two\n')
    expect(readdirSync(b).sort()).toEqual(['.git', 'one.txt', 'two.txt'])

    await git(a, 'checkout', '-q', '-b', 'feature')
    writeFileSync(join(a, 'three.txt'), 'three\n')
    await git(a, 'add', 'three.txt')
    await git(a, 'commit', '-q', '-m', 'third')
    await git(a, 'push', '-q', 'origin', 'feature')
    const feature = await git(a, 'rev-parse', 'HEAD')
    expect(await checkoutTarget(runGit, b, { branch: 'feature', sha: feature, remoteUrl: remote })).toEqual({
      branch: 'feature',
      sha: feature,
      detached: false,
    })
    expect(await git(b, 'rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('origin/feature')
  })

  test('untracked files on the target do not block a handoff unless the checkout would overwrite them', async () => {
    const pair = await repos()
    const { remote, b } = pair
    const head = await commitAndPush(pair, 'two.txt', 'two\n', 'second')

    writeFileSync(join(b, 'two.txt'), 'mine\n')
    const refusal = await failureOf(checkTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote }))
    expect(refusal.code).toBe('handoff_untracked_conflict')
    expect(refusal.params).toEqual({ files: 'two.txt', more: 0 })
    expect(readFileSync(join(b, 'two.txt'), 'utf8')).toBe('mine\n')

    await git(b, 'clean', '-qfd')
    writeFileSync(join(b, 'notes.txt'), 'scratch\n')
    expect(await checkTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote })).toBe(head)
    expect(await checkoutTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote })).toEqual({ branch: 'main', sha: head, detached: false })
    expect(readFileSync(join(b, 'two.txt'), 'utf8')).toBe('two\n')
    expect(readFileSync(join(b, 'notes.txt'), 'utf8')).toBe('scratch\n')
  })

  test('ignored files on the target that the checkout would overwrite are refused, other ignored files are not', async () => {
    const pair = await repos()
    const { remote, a, b } = pair
    mkdirSync(join(a, 'cache'))
    mkdirSync(join(a, 'logs'))
    writeFileSync(join(a, '.env'), 'TOKEN=from a\n')
    writeFileSync(join(a, 'cache', 'data'), 'a data\n')
    writeFileSync(join(a, 'logs', 'keep'), '')
    await git(a, 'add', '.env', 'cache/data', 'logs/keep')
    await git(a, 'commit', '-q', '-m', 'tracked config')
    await git(a, 'push', '-q', 'origin', 'HEAD:main')
    const head = await git(a, 'rev-parse', 'HEAD')

    writeFileSync(join(b, '.git', 'info', 'exclude'), '.env\ncache/\nlogs/\n')
    mkdirSync(join(b, 'cache'))
    mkdirSync(join(b, 'logs'))
    writeFileSync(join(b, '.env'), 'TOKEN=local secret\n')
    writeFileSync(join(b, 'cache', 'data'), 'local data\n')
    writeFileSync(join(b, 'logs', 'x.log'), 'log\n')
    const refusal = await failureOf(checkTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote }))
    expect(refusal.code).toBe('handoff_untracked_conflict')
    expect(refusal.params).toEqual({ files: '.env, cache/data', more: 0 })
    expect(readFileSync(join(b, '.env'), 'utf8')).toBe('TOKEN=local secret\n')

    rmSync(join(b, '.env'))
    rmSync(join(b, 'cache'), { recursive: true })
    expect(await checkTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote })).toBe(head)
  })

  test('non-ASCII ignored and untracked paths are compared unquoted', async () => {
    const pair = await repos()
    const { remote, a, b } = pair
    mkdirSync(join(a, 'café'))
    writeFileSync(join(a, 'café', 'data'), 'a data\n')
    writeFileSync(join(a, 'ünïcode.txt'), 'a\n')
    await git(a, 'add', 'café/data', 'ünïcode.txt')
    await git(a, 'commit', '-q', '-m', 'non-ascii')
    await git(a, 'push', '-q', 'origin', 'HEAD:main')
    const head = await git(a, 'rev-parse', 'HEAD')

    writeFileSync(join(b, '.git', 'info', 'exclude'), 'café/\n')
    mkdirSync(join(b, 'café'))
    writeFileSync(join(b, 'café', 'data'), 'local data\n')
    writeFileSync(join(b, 'ünïcode.txt'), 'local\n')
    const refusal = await failureOf(checkTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote }))
    expect(refusal.params).toEqual({ files: 'café/data, ünïcode.txt', more: 0 })
    expect(readFileSync(join(b, 'café', 'data'), 'utf8')).toBe('local data\n')
  })

  test('an overwrite found by git itself during the checkout is reported as an untracked conflict with the raw output', async () => {
    const pair = await repos()
    const { remote, b } = pair
    const head = await commitAndPush(pair, 'two.txt', 'two\n', 'second')
    const sha = await checkTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote })
    writeFileSync(join(b, 'two.txt'), 'appeared late\n')
    const failure = await failureOf(checkoutTarget(runGit, b, { branch: 'main', sha: head, remoteUrl: remote }, sha))
    expect(failure.code).toBe('handoff_untracked_conflict')
    expect(failure.detail).toContain('two.txt')
  })
})
