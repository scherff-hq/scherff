import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GITIGNORE_TEXT, MemoryRepo, runGit } from '../src/index'
import { allowRealGitTime, git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const NET_MS = 20_000
const MEM = 'projects/-a/memory'

interface Machine {
  dir: string
  repo: MemoryRepo
  remote: string
  branch: string
}

interface World {
  root: string
  remote: string
  a: Machine
  b: Machine
}

function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
}

async function machine(root: string, remote: string, name: string): Promise<Machine> {
  const dir = join(root, name, '.claude')
  const repo = new MemoryRepo({ dir, git: runGit, machine: name, netTimeoutMs: NET_MS })
  const joined = await repo.join({ url: remote }, false, false)
  if (joined.state !== 'synced') throw new Error(`join ${joined.state}`)
  return { dir, repo, remote: joined.remote, branch: joined.branch }
}

async function world(): Promise<World> {
  const root = shortDir()
  const remote = join(root, 'remote.git')
  await git(root, 'init', '-q', '--bare', '--initial-branch=main', remote)
  const a = await machine(root, remote, 'a')
  const b = await machine(root, remote, 'b')
  return { root, remote, a, b }
}

function sync(m: Machine) {
  return m.repo.sync(m.remote, m.branch)
}

async function remoteTree(w: World): Promise<string[]> {
  return (await git(w.root, '--git-dir', w.remote, 'ls-tree', '-r', '--name-only', 'main')).split('\n')
}

async function conflictWorld(): Promise<World> {
  const w = await world()
  write(w.a.dir, `${MEM}/x.md`, 'base\n')
  await sync(w.a)
  await sync(w.b)
  write(w.a.dir, `${MEM}/x.md`, 'text of a\n')
  await sync(w.a)
  write(w.b.dir, `${MEM}/x.md`, 'text of b\n')
  return w
}

describe('syncing the claude folder with the shared memory', () => {
  test('a memory written on one machine reaches the other after both sync', async () => {
    const w = await world()
    write(w.a.dir, `${MEM}/x.md`, 'from a\n')
    expect((await sync(w.a)).state).toBe('synced')
    expect((await sync(w.b)).state).toBe('synced')
    expect(readFileSync(join(w.b.dir, `${MEM}/x.md`), 'utf8')).toBe('from a\n')
  })

  test('two machines editing different files both land without a conflict', async () => {
    const w = await world()
    write(w.a.dir, `${MEM}/one.md`, 'one\n')
    write(w.b.dir, `${MEM}/two.md`, 'two\n')
    expect((await sync(w.a)).state).toBe('synced')
    expect((await sync(w.b)).state).toBe('synced')
    expect((await sync(w.a)).state).toBe('synced')
    for (const m of [w.a, w.b]) {
      expect(readFileSync(join(m.dir, `${MEM}/one.md`), 'utf8')).toBe('one\n')
      expect(readFileSync(join(m.dir, `${MEM}/two.md`), 'utf8')).toBe('two\n')
    }
    const tree = await remoteTree(w)
    expect(tree).toContain(`${MEM}/one.md`)
    expect(tree).toContain(`${MEM}/two.md`)
  })

  test('the same line edited on both machines is a conflict: the rebase is aborted and both files keep their own text', async () => {
    const w = await conflictWorld()
    const before = await git(w.root, '--git-dir', w.remote, 'rev-parse', 'main')
    const result = await sync(w.b)
    expect(result).toEqual({ state: 'conflict', paths: [`${MEM}/x.md`], secretPaths: [] })
    expect(readFileSync(join(w.b.dir, `${MEM}/x.md`), 'utf8')).toBe('text of b\n')
    expect(readFileSync(join(w.a.dir, `${MEM}/x.md`), 'utf8')).toBe('text of a\n')
    expect(existsSync(join(w.b.dir, '.git/rebase-merge'))).toBe(false)
    expect(existsSync(join(w.b.dir, '.git/rebase-apply'))).toBe(false)
    expect(await git(w.root, '--git-dir', w.remote, 'rev-parse', 'main')).toBe(before)
    expect(Number(await git(w.b.dir, 'rev-list', '--count', 'scherff/main..HEAD'))).toBeGreaterThan(0)
  })

  test('the conflict clears only after the local branch holds the remote head and nothing is unpushed', async () => {
    const w = await conflictWorld()
    expect((await sync(w.b)).state).toBe('conflict')
    expect(await w.b.repo.conflictCleared(w.b.remote, w.b.branch)).toBe(false)
    const rebased = await Bun.spawn(['git', 'rebase', 'scherff/main'], { cwd: w.b.dir, stdout: 'ignore', stderr: 'ignore' }).exited
    expect(rebased).not.toBe(0)
    expect(await w.b.repo.conflictCleared(w.b.remote, w.b.branch)).toBe(false)
    write(w.b.dir, `${MEM}/x.md`, 'text of a\ntext of b\n')
    await git(w.b.dir, 'add', `${MEM}/x.md`)
    await git(w.b.dir, '-c', 'core.editor=true', 'rebase', '--continue')
    expect(await w.b.repo.conflictCleared(w.b.remote, w.b.branch)).toBe(false)
    await git(w.b.dir, 'push', '-q', 'scherff', 'HEAD:refs/heads/main')
    expect(await w.b.repo.conflictCleared(w.b.remote, w.b.branch)).toBe(true)
  })

  test('only whitelisted paths are committed in a repo without a gitignore', async () => {
    const w = await world()
    rmSync(join(w.a.dir, '.gitignore'))
    await git(w.a.dir, 'rm', '-q', '--cached', '.gitignore')
    for (const [path, text] of Object.entries({
      'projects/-a/abc.jsonl': '{}\n',
      '.credentials.json': '{}\n',
      'settings.json': '{}\n',
      'history.jsonl': 'h\n',
      [`${MEM}/m.md`]: 'memory\n',
    }))
      write(w.a.dir, path, text)
    expect((await sync(w.a)).state).toBe('synced')
    const tree = await remoteTree(w)
    expect(tree).toContain(`${MEM}/m.md`)
    for (const bad of ['projects/-a/abc.jsonl', '.credentials.json', 'settings.json', 'history.jsonl']) expect(tree).not.toContain(bad)
  })

  test('a file that looks like a secret is held back and reported, the rest is pushed', async () => {
    const w = await world()
    write(w.a.dir, `${MEM}/key.md`, `token ghp_${'a'.repeat(36)}\n`)
    write(w.a.dir, `${MEM}/ok.md`, 'fine\n')
    const result = await sync(w.a)
    expect(result).toEqual({ state: 'synced', secretPaths: [`${MEM}/key.md`] })
    const tree = await remoteTree(w)
    expect(tree).toContain(`${MEM}/ok.md`)
    expect(tree).not.toContain(`${MEM}/key.md`)
    expect(existsSync(join(w.a.dir, `${MEM}/key.md`))).toBe(true)
  })

  test('sync reports busy and leaves the lock alone', async () => {
    const w = await world()
    write(w.a.dir, `${MEM}/x.md`, 'pending\n')
    const lock = join(w.a.dir, '.git/index.lock')
    writeFileSync(lock, 'held')
    const head = await git(w.a.dir, 'rev-parse', 'HEAD')
    expect(await sync(w.a)).toEqual({ state: 'busy', secretPaths: [] })
    expect(readFileSync(lock, 'utf8')).toBe('held')
    expect(await git(w.a.dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(await remoteTree(w)).not.toContain(`${MEM}/x.md`)
  })

  test('a rejected push is retried once after a rebase', async () => {
    const w = await world()
    const hook = join(w.remote, 'hooks/pre-receive')
    const marker = join(w.root, 'rejected-once')
    write(w.b.dir, `${MEM}/two.md`, 'two\n')
    write(w.a.dir, `${MEM}/one.md`, 'one\n')
    writeFileSync(
      hook,
      `#!/bin/sh\nif [ ! -f "${marker}" ]; then touch "${marker}"; (cd "${w.b.dir}" && git add -A && git -c user.name=t -c user.email=t@example.com commit -q -m other && git push -q scherff HEAD:refs/heads/main) >/dev/null 2>&1; exit 1; fi\n`,
      { mode: 0o755 },
    )
    const result = await sync(w.a)
    expect(existsSync(marker)).toBe(true)
    expect(result.state).toBe('synced')
    expect(await remoteTree(w)).toContain(`${MEM}/one.md`)
  })

  test('an unreachable remote is reported and the local commit is kept', async () => {
    const w = await world()
    write(w.a.dir, `${MEM}/x.md`, 'local\n')
    renameSync(w.remote, `${w.remote}.moved`)
    const result = await sync(w.a)
    expect(result).toEqual({ state: 'unreachable', secretPaths: [], cause: { kind: 'not_found' } })
    expect(await git(w.a.dir, 'ls-files', `${MEM}/x.md`)).toBe(`${MEM}/x.md`)
    expect(await git(w.a.dir, 'status', '--porcelain', '--untracked-files=no')).toBe('')
  })

  test('missing shared paths are listed for a narrow existing gitignore', async () => {
    const w = await world()
    writeFileSync(
      join(w.a.dir, '.gitignore'),
      ['/*', '!/.gitignore', '!/CLAUDE.md', '!/runbooks/', '!/projects/', '/projects/*/*', '!/projects/*/memory/'].join('\n') + '\n',
    )
    expect(await w.a.repo.missingShared()).toEqual(['GEMINI.md', 'scherff-memory-rules.md', 'skills/', 'agents/', 'commands/'])
    writeFileSync(join(w.a.dir, '.gitignore'), GITIGNORE_TEXT)
    expect(await w.a.repo.missingShared()).toEqual([])
  })
})
