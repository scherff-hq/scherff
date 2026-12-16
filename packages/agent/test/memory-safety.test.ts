import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRepo, runGit } from '../src/index'
import { failureOf } from './support/failure'
import { allowRealGitTime, git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const NET_MS = 20_000
const MEM = 'projects/-a/memory'
const SECRET = `key ghp_${'a'.repeat(36)}\n`

interface Machine {
  dir: string
  repo: MemoryRepo
  remote: string
  branch: string
}

function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
}

function repoAt(dir: string, name: string): MemoryRepo {
  return new MemoryRepo({ dir, git: runGit, machine: name, netTimeoutMs: NET_MS })
}

async function bare(): Promise<{ root: string; remote: string }> {
  const root = shortDir()
  const remote = join(root, 'remote.git')
  await git(root, 'init', '-q', '--bare', '--initial-branch=main', remote)
  return { root, remote }
}

async function machine(root: string, remote: string, name: string): Promise<Machine> {
  const dir = join(root, name, '.claude')
  const repo = repoAt(dir, name)
  const joined = await repo.join({ url: remote }, false, false)
  if (joined.state !== 'synced') throw new Error(`join ${joined.state}`)
  return { dir, repo, remote: joined.remote, branch: joined.branch }
}

function sync(m: Machine) {
  return m.repo.sync(m.remote, m.branch)
}

async function remoteTree(root: string, remote: string): Promise<string[]> {
  const out = await runGit(root, ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'])
  return out.code === 0 ? out.out.split('\n').filter((l) => l !== '') : []
}

describe('a held back file does not stop the sync of the other files', () => {
  test('a tracked file that gained a secret stays out while a new file still reaches the remote', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, `${MEM}/key.md`, 'plain\n')
    expect((await sync(a)).state).toBe('synced')
    write(a.dir, `${MEM}/key.md`, SECRET)
    write(a.dir, `${MEM}/other.md`, 'other\n')
    const result = await sync(a)
    expect(result).toEqual({ state: 'synced', secretPaths: [`${MEM}/key.md`] })
    expect(await remoteTree(root, remote)).toContain(`${MEM}/other.md`)
    expect(readFileSync(join(a.dir, `${MEM}/key.md`), 'utf8')).toBe(SECRET)
    const shown = await runGit(root, ['--git-dir', remote, 'show', `main:${MEM}/key.md`])
    expect(shown.out).toBe('plain\n')
  })

  test('the next rounds still sync after the remote moved and keep reporting the held file', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    const b = await machine(root, remote, 'b')
    write(a.dir, `${MEM}/key.md`, 'plain\n')
    await sync(a)
    await sync(b)
    write(a.dir, `${MEM}/key.md`, SECRET)
    write(a.dir, `${MEM}/one.md`, 'one\n')
    expect((await sync(a)).state).toBe('synced')
    write(b.dir, `${MEM}/two.md`, 'two\n')
    expect((await sync(b)).state).toBe('synced')
    write(a.dir, `${MEM}/three.md`, 'three\n')
    const result = await sync(a)
    expect(result).toEqual({ state: 'synced', secretPaths: [`${MEM}/key.md`] })
    const tree = await remoteTree(root, remote)
    for (const name of ['one', 'two', 'three']) expect(tree).toContain(`${MEM}/${name}.md`)
    expect(readFileSync(join(a.dir, `${MEM}/two.md`), 'utf8')).toBe('two\n')
    expect(readFileSync(join(a.dir, `${MEM}/key.md`), 'utf8')).toBe(SECRET)
  })

  test('a remote change to the held file itself is a conflict on that path and the file is never touched', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    const b = await machine(root, remote, 'b')
    write(a.dir, `${MEM}/key.md`, 'plain\n')
    await sync(a)
    await sync(b)
    write(b.dir, `${MEM}/key.md`, 'changed on b\n')
    await sync(b)
    write(a.dir, `${MEM}/key.md`, SECRET)
    const result = await sync(a)
    expect(result).toEqual({ state: 'conflict', paths: [`${MEM}/key.md`], secretPaths: [`${MEM}/key.md`] })
    expect(readFileSync(join(a.dir, `${MEM}/key.md`), 'utf8')).toBe(SECRET)
  })

  test('the first sync after joining reports the held file instead of stalling', async () => {
    const { root, remote } = await bare()
    const dir = join(root, 'c', '.claude')
    write(dir, `${MEM}/key.md`, SECRET)
    write(dir, `${MEM}/ok.md`, 'ok\n')
    const repo = repoAt(dir, 'c')
    const joined = await repo.join({ url: remote }, false, false)
    expect(joined.state).toBe('synced')
    const tree = await remoteTree(root, remote)
    expect(tree).toContain(`${MEM}/ok.md`)
    expect(tree).not.toContain(`${MEM}/key.md`)
  })
})

describe('only whitelisted content reaches the remote', () => {
  test('a foreign file staged by hand blocks the commit and nothing is pushed', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, 'settings.json', '{"hooks":1}\n')
    await git(a.dir, 'add', '-f', 'settings.json')
    write(a.dir, `${MEM}/m.md`, 'memory\n')
    const result = await sync(a)
    expect(result).toEqual({ state: 'blocked', reason: 'foreign_staged', paths: ['settings.json'], secretPaths: [] })
    expect(await remoteTree(root, remote)).not.toContain('settings.json')
  })

  test('local history that holds credentials is not pushed when joining an empty repository', async () => {
    const { root, remote } = await bare()
    const dir = join(root, 'c', '.claude')
    mkdirSync(dir, { recursive: true })
    await git(dir, 'init', '-q', '--initial-branch=main')
    write(dir, '.credentials.json', '{"t":1}\n')
    write(dir, 'history.jsonl', 'h\n')
    await git(dir, 'add', '-f', '.credentials.json', 'history.jsonl')
    await git(dir, 'commit', '-q', '-m', 'mine')
    await git(dir, 'rm', '-q', '--cached', 'history.jsonl')
    await git(dir, 'commit', '-q', '-m', 'drop')
    const joined = await repoAt(dir, 'c').join({ url: remote }, false, false)
    expect(joined).toMatchObject({ state: 'blocked', reason: 'unshared_history' })
    const paths = joined.state === 'blocked' ? (joined.paths ?? []) : []
    expect(paths).toContain('.credentials.json')
    expect(paths).toContain('history.jsonl')
    expect(await remoteTree(root, remote)).toEqual([])
    const heads = await runGit(root, ['--git-dir', remote, 'for-each-ref'])
    expect(heads.out).toBe('')
  })

  test('local commits with foreign files are not pushed by a later sync either', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, 'settings.json', '{}\n')
    await git(a.dir, 'add', '-f', 'settings.json')
    await git(a.dir, 'commit', '-q', '-m', 'oops')
    const result = await sync(a)
    expect(result).toEqual({ state: 'blocked', reason: 'unshared_history', paths: ['settings.json'], secretPaths: [] })
    expect(await remoteTree(root, remote)).not.toContain('settings.json')
  })
})

describe('a merge or cherry-pick in progress is left alone', () => {
  test('a user merge with conflict markers is busy and never committed or pushed', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    const b = await machine(root, remote, 'b')
    write(a.dir, `${MEM}/x.md`, 'base\n')
    await sync(a)
    await sync(b)
    write(a.dir, `${MEM}/x.md`, 'from a\n')
    await sync(a)
    write(b.dir, `${MEM}/x.md`, 'from b\n')
    await git(b.dir, 'add', '-A')
    await git(b.dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'b edit')
    await git(b.dir, 'fetch', '-q', 'scherff')
    const merged = await runGit(b.dir, ['merge', '--no-edit', 'scherff/main'])
    expect(merged.code).not.toBe(0)
    const result = await sync(b)
    expect(result.state).toBe('busy')
    const shown = await runGit(root, ['--git-dir', remote, 'show', `main:${MEM}/x.md`])
    expect(shown.out).toBe('from a\n')
    expect(readFileSync(join(b.dir, `${MEM}/x.md`), 'utf8')).toContain('<<<<<<<')
  })
})

describe('widening and merging leave user work alone', () => {
  test('widen while a user merge is in progress touches nothing and is refused', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    const b = await machine(root, remote, 'b')
    write(a.dir, `${MEM}/x.md`, 'base\n')
    await sync(a)
    await sync(b)
    const ignore = readFileSync(join(b.dir, '.gitignore'), 'utf8')
    const narrowed = ignore.replace('!/skills/\n', '')
    expect(narrowed).not.toBe(ignore)
    writeFileSync(join(b.dir, '.gitignore'), narrowed)
    await sync(b)
    write(a.dir, `${MEM}/x.md`, 'from a\n')
    await sync(a)
    write(b.dir, `${MEM}/x.md`, 'from b\n')
    await git(b.dir, 'add', '-A')
    await git(b.dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'b edit')
    await git(b.dir, 'fetch', '-q', 'scherff')
    expect((await runGit(b.dir, ['merge', '--no-edit', 'scherff/main'])).code).not.toBe(0)
    const head = await git(b.dir, 'rev-parse', 'HEAD')
    expect((await failureOf(b.repo.widen())).code).toBe('memory_busy')
    expect(existsSync(join(b.dir, '.git', 'MERGE_HEAD'))).toBe(true)
    expect(await git(b.dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(join(b.dir, '.gitignore'), 'utf8')).toBe(narrowed)
    expect(readFileSync(join(b.dir, `${MEM}/x.md`), 'utf8')).toContain('<<<<<<<')
    expect((await sync(b)).state).toBe('busy')
  })

  test('no staging path commits while a lock or merge is present', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    writeFileSync(join(a.dir, '.git', 'MERGE_HEAD'), `${await git(a.dir, 'rev-parse', 'HEAD')}\n`)
    write(a.dir, `${MEM}/new.md`, 'new\n')
    const head = await git(a.dir, 'rev-parse', 'HEAD')
    expect(await a.repo.stageAndCommit('sync')).toEqual({ held: [], foreign: [], busy: true })
    expect(await git(a.dir, 'rev-parse', 'HEAD')).toBe(head)
  })

  test('a user merge.autoStash setting never stashes a held file or writes markers into it', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    const b = await machine(root, remote, 'b')
    write(a.dir, `${MEM}/key.md`, 'plain\n')
    await sync(a)
    await sync(b)
    write(b.dir, `${MEM}/key.md`, 'plain from b\n')
    await sync(b)
    await git(a.dir, 'config', 'merge.autoStash', 'true')
    await git(a.dir, 'config', 'rebase.autoStash', 'true')
    write(a.dir, `${MEM}/key.md`, SECRET)
    await sync(a)
    expect(readFileSync(join(a.dir, `${MEM}/key.md`), 'utf8')).toBe(SECRET)
    expect(await git(a.dir, 'stash', 'list')).toBe('')
  })
})

describe('a join conflict is kept', () => {
  test('joining again after a conflict stays a conflict and the remote text is not replaced', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, 'CLAUDE.md', 'shared rules\n')
    expect((await sync(a)).state).toBe('synced')
    const dir = join(root, 'c', '.claude')
    write(dir, 'CLAUDE.md', 'mine only\n')
    const repo = repoAt(dir, 'c')
    const first = await repo.join({ url: remote }, false, false)
    expect(first).toMatchObject({ state: 'conflict', paths: ['CLAUDE.md'] })
    const again = await repoAt(dir, 'c').join({ url: remote }, false, false)
    expect(again).toMatchObject({ state: 'conflict', paths: ['CLAUDE.md'] })
    const shown = await runGit(root, ['--git-dir', remote, 'show', 'main:CLAUDE.md'])
    expect(shown.out).toBe('shared rules\n')
    expect(await repo.conflictCleared('scherff', 'main')).toBe(false)
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('mine only\n')
  })
})

describe('joining never writes outside the shared set or over a local entry', () => {
  test('a local file where the remote has a folder is reported and left in place', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, 'runbooks/a.md', 'run\n')
    await sync(a)
    const dir = join(root, 'c', '.claude')
    write(dir, 'runbooks', 'my file\n')
    const joined = await repoAt(dir, 'c').join({ url: remote }, false, false)
    expect(joined).toEqual({ state: 'blocked', reason: 'path_clash', paths: ['runbooks/a.md'] })
    expect(readFileSync(join(dir, 'runbooks'), 'utf8')).toBe('my file\n')
  })

  test('a local symlink where the remote has a folder is reported and left in place', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, 'skills/x.md', 'skill\n')
    await sync(a)
    const dir = join(root, 'c', '.claude')
    const dotfiles = join(root, 'dotfiles', 'skills')
    mkdirSync(dotfiles, { recursive: true })
    writeFileSync(join(dotfiles, 'mine.md'), 'mine\n')
    mkdirSync(dir, { recursive: true })
    symlinkSync(dotfiles, join(dir, 'skills'))
    const joined = await repoAt(dir, 'c').join({ url: remote }, false, false)
    expect(joined).toEqual({ state: 'blocked', reason: 'path_clash', paths: ['skills/x.md'] })
    expect(lstatSync(join(dir, 'skills')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(dir, 'skills'))).toBe(dotfiles)
    expect(existsSync(join(dotfiles, 'x.md'))).toBe(false)
  })

  test('files outside the shared set in the remote are reported and never written', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, 'settings.json', '{"hooks":1}\n')
    await git(a.dir, 'add', '-f', 'settings.json')
    await git(a.dir, 'commit', '-q', '-m', 'oops')
    await git(a.dir, 'push', '-q', 'scherff', 'HEAD:refs/heads/main')
    const dir = join(root, 'c', '.claude')
    const joined = await repoAt(dir, 'c').join({ url: remote }, false, false)
    expect(joined).toEqual({ state: 'blocked', reason: 'unshared_files', paths: ['settings.json'] })
    expect(existsSync(join(dir, 'settings.json'))).toBe(false)
  })

  test('a remote path with glob characters cannot overwrite another local file', async () => {
    const { root, remote } = await bare()
    const a = await machine(root, remote, 'a')
    write(a.dir, `${MEM}/[a].md`, 'remote\n')
    await sync(a)
    const dir = join(root, 'c', '.claude')
    write(dir, `${MEM}/a.md`, 'local a\n')
    const joined = await repoAt(dir, 'c').join({ url: remote }, false, false)
    expect(joined.state).toBe('synced')
    expect(readFileSync(join(dir, `${MEM}/a.md`), 'utf8')).toBe('local a\n')
    expect(readFileSync(join(dir, `${MEM}/[a].md`), 'utf8')).toBe('remote\n')
  })
})
