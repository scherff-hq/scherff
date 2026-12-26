import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { runGit } from '../src/index'
import { command, dataOf, done, errorOf } from './support/core'
import { allowRealGitTime, git, repos } from './support/git'
import { cleanupDirs } from './support/sessions'
import { favoriteSetup, remoteRefs, snapshotFromA, withGit } from './support/sync'

afterAll(cleanupDirs)
allowRealGitTime()

describe('localWork and syncPrepare', () => {
  test('localWork reports the repo state and is refused outside favorites', async () => {
    const { a, root } = await repos()
    const s = favoriteSetup([a])
    writeFileSync(join(a, 'one.txt'), 'changed\n')
    expect(dataOf(await command(s, 'localWork', { path: a }))).toMatchObject({ dirty: 1, unpushed: false, branch: 'main' })
    const outside = join(root, 'remote.git')
    expect(errorOf(await command(s, 'localWork', { path: outside }))).toEqual({ code: 'cwd_refused', params: { cwd: outside } })
  })

  test('syncPrepare pushes a snapshot of dirty work and returns nothing for a clean tree', async () => {
    const { a, remote } = await repos()
    const s = favoriteSetup([a])
    const clean = dataOf(await command(s, 'syncPrepare', { cwd: a })) as { work: { dirty: number; unpushed: boolean }; snapshot?: unknown }
    expect(clean.work).toMatchObject({ dirty: 0, unpushed: false })
    expect(clean.snapshot).toBeUndefined()
    writeFileSync(join(a, 'one.txt'), 'changed\n')
    const r = dataOf(await command(s, 'syncPrepare', { cwd: a })) as { work: { dirty: number }; snapshot: { sha: string; ref: string } }
    expect(r.work.dirty).toBe(1)
    expect(r.snapshot.ref).toBe('scherff/wip/mac/main')
    expect(await git(remote, 'rev-parse', 'refs/heads/scherff/wip/mac/main')).toBe(r.snapshot.sha)
  })

  test('syncPrepare is refused outside favorites without running git', async () => {
    const calls: string[][] = []
    const s = setup2(calls)
    expect(errorOf(await command(s, 'syncPrepare', { cwd: '/etc' }))).toEqual({ code: 'cwd_refused', params: { cwd: '/etc' } })
    expect(calls).toEqual([])
  })

  test('syncApply is refused outside favorites', async () => {
    const s = favoriteSetup([])
    const target = { sha: 'a'.repeat(40), wip: true, refs: ['scherff/wip/mac/main'] }
    expect(errorOf(await command(s, 'syncApply', { path: '/etc', target })).code).toBe('cwd_refused')
  })

  test('syncApply refs must be wip refs or the target branch and branch names are checked', async () => {
    const calls: string[][] = []
    const demo = mkdtempSync(join(tmpdir(), 'sch-ref-'))
    const s = favoriteSetup(
      [demo],
      withGit((_c, args) => (calls.push(args), Promise.resolve({ code: 1, out: 'x' }))),
    )
    const sha = 'a'.repeat(40)
    for (const target of [
      { sha, branch: 'main', refs: ['refs/heads/other'] },
      { sha, branch: 'main', refs: ['other'] },
      { sha, branch: '-main', refs: ['-main'] },
      { sha, branch: 'a:b', refs: ['a:b'] },
      { sha, refs: ['scherff/wip/../main'] },
      { sha, refs: ['+scherff/wip/x'] },
      { sha: 'nothex', refs: ['scherff/wip/mac/main'] },
    ]) {
      expect(errorOf(await command(s, 'syncApply', { path: demo, target })).code).toBe('unknown_command')
    }
    expect(calls).toEqual([])
    for (const target of [
      { sha, branch: 'feat', refs: ['feat'] },
      { sha, branch: 'feat', wip: true, refs: ['scherff/wip/mac/feat'] },
    ]) {
      await command(s, 'syncApply', { path: demo, target })
      expect(calls.length).toBeGreaterThan(0)
      calls.length = 0
    }
  })
})

function setup2(calls: string[][]) {
  return favoriteSetup(
    [],
    withGit((_c, args) => (calls.push(args), Promise.resolve({ code: 0, out: '' }))),
  )
}

describe('syncApply with a backup', () => {
  test('checks out the target snapshot and backs up local work first', async () => {
    const { a, b, remote } = await repos()
    const s = favoriteSetup([a, b])
    writeFileSync(join(a, 'one.txt'), 'from a\n')
    const prep = dataOf(await command(s, 'syncPrepare', { cwd: a })) as { snapshot: { sha: string } }
    await git(a, 'push', '-q', 'origin', `${prep.snapshot.sha}:refs/heads/scherff/wip/other/main`)
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    const target = { branch: 'main', sha: prep.snapshot.sha, wip: true, refs: ['scherff/wip/other/main'] }
    const r = dataOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })) as { git: { sha: string; detached: boolean }; backup: string }
    expect(r.git).toMatchObject({ sha: prep.snapshot.sha, detached: true })
    expect(r.backup).toBe('scherff/wip/mac.backup/main-19700101000001')
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('from a\n')
    expect(await git(remote, 'show', `${r.backup}:one.txt`)).toBe('local b')
    expect(await git(b, 'stash', 'list')).toContain('scherff sync backup')
    expect(await git(b, 'show', 'stash@{0}:one.txt')).toBe('local b')
  })

  test('refuses an untracked overwrite before touching anything or pushing', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const s = favoriteSetup([b])
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    writeFileSync(join(b, 'two.txt'), 'untracked b\n')
    expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })).code).toBe('handoff_untracked_conflict')
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    expect(readFileSync(join(b, 'two.txt'), 'utf8')).toBe('untracked b\n')
    expect(await git(b, 'stash', 'list')).toBe('')
    expect(await remoteRefs(remote)).toEqual(['refs/heads/scherff/wip/other/main'])
  })

  test('refuses an ignored local file that the target tracks before touching anything', async () => {
    const { a, b, remote } = await repos()
    writeFileSync(join(a, '.env'), 'TOKEN=from a\n')
    await git(a, 'add', '.env')
    const tree = await git(a, 'write-tree')
    const sha = await git(a, 'commit-tree', tree, '-p', 'HEAD', '-m', 'snap')
    await git(a, 'push', '-q', 'origin', `${sha}:refs/heads/scherff/wip/other/main`)
    const s = favoriteSetup([b])
    writeFileSync(join(b, '.git', 'info', 'exclude'), '.env\n')
    writeFileSync(join(b, '.env'), 'TOKEN=local secret\n')
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    const target = { branch: 'main', sha, wip: true, refs: ['scherff/wip/other/main'] }
    expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })).code).toBe('handoff_untracked_conflict')
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    await git(b, 'checkout', '-q', '--', 'one.txt')
    const clean = errorOf(await command(s, 'syncApply', { path: b, target }))
    expect(clean.code).toBe('handoff_untracked_conflict')
    expect(clean.params?.files).toContain('.env')
    expect(readFileSync(join(b, '.env'), 'utf8')).toBe('TOKEN=local secret\n')
    expect(await git(b, 'stash', 'list')).toBe('')
    expect(await remoteRefs(remote)).toEqual(['refs/heads/scherff/wip/other/main'])
  })

  test('refuses a target sha that is not a commit before touching anything', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const s = favoriteSetup([b])
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    expect((await command(s, 'syncApply', { path: b, target: { ...target, sha: 'f'.repeat(40) }, backupFirst: true })).ok).toBe(false)
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    expect(await git(b, 'stash', 'list')).toBe('')
    expect(await remoteRefs(remote)).toEqual(['refs/heads/scherff/wip/other/main'])
  })

  test('refuses partially staged work and an unstaged removal kept on disk', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const s = favoriteSetup([b])
    writeFileSync(join(b, 'one.txt'), 'staged\n')
    await git(b, 'add', 'one.txt')
    writeFileSync(join(b, 'one.txt'), 'staged then edited\n')
    expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })).code).toBe('sync_partial_staged')
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('staged then edited\n')
    expect(await git(b, 'show', ':one.txt')).toBe('staged')
    await git(b, 'checkout', '-q', 'HEAD', '--', 'one.txt')
    writeFileSync(join(b, 'three.txt'), 'three\n')
    await git(b, 'add', 'three.txt')
    await git(b, 'commit', '-q', '-m', 'local only')
    await git(b, 'rm', '-q', '--cached', 'three.txt')
    writeFileSync(join(b, 'three.txt'), 'kept on disk\n')
    expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })).code).toBe('sync_partial_staged')
    expect(readFileSync(join(b, 'three.txt'), 'utf8')).toBe('kept on disk\n')
    expect(await git(b, 'stash', 'list')).toBe('')
    expect(await remoteRefs(remote)).toEqual(['refs/heads/scherff/wip/other/main'])
  })

  test('an assume-unchanged file is refused before touching anything, with or without backupFirst', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const s = favoriteSetup([b])
    await git(b, 'update-index', '--assume-unchanged', 'one.txt')
    writeFileSync(join(b, 'one.txt'), 'hidden local\n')
    for (const backupFirst of [true, false]) {
      expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst })).code).toBe('sync_assume_unchanged')
    }
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('hidden local\n')
    expect(await git(b, 'stash', 'list')).toBe('')
    expect(await remoteRefs(remote)).toEqual(['refs/heads/scherff/wip/other/main'])
    expect(await git(b, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
  })
})

describe('syncApply backup failures', () => {
  test('a checkout failing after the discard restores index and work tree and names the backup', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const racing: typeof runGit = async (cwd, args, env) => {
      const r = await runGit(cwd, args, env)
      if (args[0] === 'read-tree' && cwd === b) writeFileSync(join(b, 'two.txt'), 'appeared\n')
      return r
    }
    const s = favoriteSetup([b], withGit(racing))
    const head = await git(b, 'rev-parse', 'HEAD')
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    writeFileSync(join(b, 'new.txt'), 'staged new\n')
    await git(b, 'add', 'new.txt')
    const e = errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true }))
    expect(e.params).toMatchObject({ backup: 'scherff/wip/mac.backup/main-19700101000001' })
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(head)
    expect(await git(b, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    expect(await git(b, 'show', ':new.txt')).toBe('staged new')
    expect(await git(remote, 'show', 'scherff/wip/mac.backup/main-19700101000001:one.txt')).toBe('local b')
  })

  test('a failed read-tree whose restore also fails names the stash that holds the local work', async () => {
    const { a, b } = await repos()
    const target = await snapshotFromA(a)
    const broken: typeof runGit = (cwd, args, env, ms) => {
      if (cwd === b && (args[0] === 'read-tree' || (args[0] === 'stash' && args[1] === 'apply'))) return Promise.resolve({ code: 1, out: `${args[0]} broke` })
      return runGit(cwd, args, env, ms)
    }
    const s = favoriteSetup([b], withGit(broken))
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    const e = errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true }))
    const stash = await git(b, 'rev-parse', 'stash@{0}')
    expect(e.code).toBe('sync_restore_failed')
    expect(e.params).toMatchObject({ stash, cause: 'git_failed', backup: 'scherff/wip/mac.backup/main-19700101000001' })
    expect(e.detail).toBe('read-tree broke')
  })

  test('tracked edits saved during the backup push survive and syncApply fails', async () => {
    const { a, b } = await repos()
    const wrapped: typeof runGit = async (cwd, args, env) => {
      const r = await runGit(cwd, args, env)
      if (args[0] === 'push' && cwd === b) writeFileSync(join(b, 'one.txt'), 'edited during push\n')
      return r
    }
    const s = favoriteSetup([b], withGit(wrapped))
    const head = await git(a, 'rev-parse', 'HEAD')
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    const e = errorOf(await command(s, 'syncApply', { path: b, target: { branch: 'main', sha: head, wip: true, refs: ['main'] }, backupFirst: true }))
    expect(e.code).toBe('sync_work_changed')
    expect(e.params?.backup).toBeDefined()
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('edited during push\n')
  })

  test('a failing backup push leaves the working tree untouched', async () => {
    const { a, b } = await repos()
    const failing: typeof runGit = (cwd, args, env) => (args[0] === 'push' ? Promise.resolve({ code: 1, out: 'rejected' }) : runGit(cwd, args, env))
    const s = favoriteSetup([b], withGit(failing))
    const head = await git(a, 'rev-parse', 'HEAD')
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    expect(errorOf(await command(s, 'syncApply', { path: b, target: { branch: 'main', sha: head, wip: true, refs: ['main'] }, backupFirst: true })).code).toBe(
      'git_failed',
    )
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
  })

  test('two backups of the same branch get separate refs and both survive a later syncPrepare', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const s = favoriteSetup([b])
    writeFileSync(join(b, 'one.txt'), 'first local\n')
    const one = dataOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })) as { backup: string }
    await git(b, 'checkout', '-q', 'main')
    s.clock.advance(5_000)
    writeFileSync(join(b, 'one.txt'), 'second local\n')
    const two = dataOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })) as { backup: string }
    expect(one.backup).toBe('scherff/wip/mac.backup/main-19700101000001')
    expect(two.backup).toBe('scherff/wip/mac.backup/main-19700101000006')
    await git(b, 'checkout', '-q', 'main')
    writeFileSync(join(b, 'one.txt'), 'third local\n')
    done(await command(s, 'syncPrepare', { cwd: b }))
    expect(await git(remote, 'show', `${one.backup}:one.txt`)).toBe('first local')
    expect(await git(remote, 'show', `${two.backup}:one.txt`)).toBe('second local')
    expect(await git(remote, 'show', 'scherff/wip/mac/main:one.txt')).toBe('third local')
  })

  test('a backup still works after a sync snapshot of a branch named backup', async () => {
    const { a, b, remote } = await repos()
    const target = await snapshotFromA(a)
    const s = favoriteSetup([b])
    await git(b, 'checkout', '-q', '-b', 'backup')
    writeFileSync(join(b, 'one.txt'), 'on backup branch\n')
    expect((dataOf(await command(s, 'syncPrepare', { cwd: b })) as { snapshot: { ref: string } }).snapshot.ref).toBe('scherff/wip/mac/backup')
    await git(b, 'checkout', '-q', '--', 'one.txt')
    await git(b, 'checkout', '-q', 'main')
    writeFileSync(join(b, 'one.txt'), 'local main\n')
    const r = dataOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })) as { backup: string }
    expect(r.backup).toBe('scherff/wip/mac.backup/main-19700101000001')
    expect(await git(remote, 'show', 'scherff/wip/mac.backup/main-19700101000001:one.txt')).toBe('local main')
    expect(await git(remote, 'show', 'scherff/wip/mac/backup:one.txt')).toBe('on backup branch')
  })
})
