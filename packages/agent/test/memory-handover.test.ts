import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRepo, runGit } from '../src/index'
import { allowRealGitTime, git } from './support/git'
import { failureOf } from './support/failure'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const NET_MS = 20_000
const OWNER_IGNORE = ['/*', '!/.gitignore', '!/CLAUDE.md', '!/runbooks/', '!/projects/', '/projects/*/*', '!/projects/*/memory/'].join('\n')

function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
}

async function bare(root: string, name: string): Promise<string> {
  const remote = join(root, `${name}.git`)
  await git(root, 'init', '-q', '--bare', '--initial-branch=main', remote)
  return remote
}

function repoAt(dir: string): MemoryRepo {
  return new MemoryRepo({ dir, git: runGit, machine: 'm', netTimeoutMs: NET_MS })
}

async function joined(root: string, remote: string, header?: string) {
  const dir = join(root, 'home', '.claude')
  const repo = repoAt(dir)
  const result = await repo.join(header === undefined ? { url: remote } : { url: remote, header }, false, false)
  if (result.state !== 'synced') throw new Error(`join ${result.state}`)
  return { dir, repo, remote: result.remote, branch: result.branch }
}

describe('handing the memory over and widening an own repository', () => {
  test('hand-over pushes the full history to an empty new repository', async () => {
    const root = shortDir()
    const old = await bare(root, 'old')
    const next = await bare(root, 'next')
    const m = await joined(root, old)
    write(m.dir, 'projects/-a/memory/x.md', 'one\n')
    await m.repo.sync(m.remote, m.branch)
    write(m.dir, 'projects/-a/memory/y.md', 'two\n')
    await m.repo.sync(m.remote, m.branch)
    await m.repo.handover(next, m.branch)
    const local = await git(m.dir, 'log', '--format=%H', 'HEAD')
    expect(await git(root, '--git-dir', next, 'log', '--format=%H', 'main')).toBe(local)
  })

  test('hand-over refuses a repository with unrelated history and pushes nothing', async () => {
    const root = shortDir()
    const old = await bare(root, 'old')
    const next = await bare(root, 'next')
    const other = join(root, 'other')
    await git(root, 'clone', '-q', next, other)
    write(other, 'readme.txt', 'else\n')
    await git(other, 'add', '.')
    await git(other, 'commit', '-q', '-m', 'else')
    await git(other, 'push', '-q', 'origin', 'HEAD:main')
    const before = await git(root, '--git-dir', next, 'rev-parse', 'main')
    const m = await joined(root, old)
    write(m.dir, 'projects/-a/memory/x.md', 'one\n')
    await m.repo.sync(m.remote, m.branch)
    expect((await failureOf(m.repo.handover(next, m.branch))).code).toBe('memory_unrelated_history')
    expect(await git(root, '--git-dir', next, 'rev-parse', 'main')).toBe(before)
  })

  test('hand-over to an unreachable address is refused with no access', async () => {
    const root = shortDir()
    const m = await joined(root, await bare(root, 'old'))
    expect((await failureOf(m.repo.handover(join(root, 'missing.git'), m.branch))).code).toBe('memory_no_access')
  })

  test('a machine that followed the hub copy switches its remote to the new repository and drops the token header', async () => {
    const root = shortDir()
    const old = await bare(root, 'old')
    const next = await bare(root, 'next')
    const m = await joined(root, old, 'Authorization: Bearer secret')
    expect(await git(m.dir, 'config', '--get', `http.${old}.extraHeader`)).toBe('Authorization: Bearer secret')
    expect(await m.repo.switchRemote(old, next)).toBe(true)
    expect(await git(m.dir, 'remote', 'get-url', m.remote)).toBe(next)
    expect((await runGit(m.dir, ['config', '--get', `http.${old}.extraHeader`])).code).not.toBe(0)
    expect(await m.repo.switchRemote(old, next)).toBe(false)
  })

  test('widen appends only the missing lines and keeps the existing gitignore lines in order', async () => {
    const root = shortDir()
    const remote = await bare(root, 'own')
    const dir = join(root, 'home', '.claude')
    mkdirSync(dir, { recursive: true })
    await git(dir, 'init', '-q', '--initial-branch=main')
    write(dir, '.gitignore', OWNER_IGNORE)
    write(dir, 'CLAUDE.md', 'rules\n')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-q', '-m', 'start')
    const repo = repoAt(dir)
    const result = await repo.join({ url: remote }, false, false)
    if (result.state !== 'synced') throw new Error(result.state)
    write(dir, 'skills/x.md', 'skill\n')
    expect((await repo.sync(result.remote, result.branch)).state).toBe('synced')
    expect(await git(root, '--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('skills/x.md')
    const added = await repo.widen()
    expect(added).toEqual(['GEMINI.md', 'scherff-memory-rules.md', 'skills/', 'agents/', 'commands/'])
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe(`${OWNER_IGNORE}\n!/GEMINI.md\n!/scherff-memory-rules.md\n!/skills/\n!/agents/\n!/commands/\n`)
    expect((await repo.sync(result.remote, result.branch)).state).toBe('synced')
    expect(await git(root, '--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main')).toContain('skills/x.md')
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('rules\n')
    expect(await repo.widen()).toEqual([])
  })
})
