import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GEMINI_TEXT, GITIGNORE_TEXT, MemoryRepo, RULES_FILE, RULES_REFERENCE, rulesText, runGit } from '../src/index'
import { allowRealGitTime, git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const NET_MS = 20_000

interface World {
  root: string
  dir: string
  remote: string
  repo: MemoryRepo
}

async function world(): Promise<World> {
  const root = shortDir()
  const remote = join(root, 'remote.git')
  await git(root, 'init', '-q', '--bare', '--initial-branch=main', remote)
  const dir = join(root, 'home', '.claude')
  return { root, dir, remote, repo: new MemoryRepo({ dir, git: runGit, machine: 'mac', netTimeoutMs: NET_MS }) }
}

async function publish(w: World, files: Record<string, string>): Promise<string> {
  const work = join(w.root, 'publisher')
  await git(w.root, 'clone', '-q', w.remote, work)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(work, name, '..'), { recursive: true })
    writeFileSync(join(work, name), text)
  }
  await git(work, 'add', '-A')
  await git(work, 'commit', '-q', '-m', 'publish')
  await git(work, 'push', '-q', 'origin', 'HEAD:main')
  return git(work, 'rev-parse', 'HEAD')
}

async function remoteFile(w: World, path: string): Promise<string> {
  return git(w.root, '--git-dir', w.remote, 'show', `main:${path}`)
}

describe('joining the claude folder to the shared memory source', () => {
  test('a fresh machine with an empty source seeds gitignore and the Gemini file and pushes them', async () => {
    const w = await world()
    const result = await w.repo.join({ url: w.remote }, false, false)
    expect(result).toEqual({ state: 'synced', remote: 'scherff', branch: 'main' })
    expect(await git(w.root, '--git-dir', w.remote, 'show', 'main:.gitignore')).toBe(GITIGNORE_TEXT.trim())
    expect(await remoteFile(w, 'GEMINI.md')).toBe(GEMINI_TEXT.trim())
    expect(statSync(w.dir).mode & 0o777).toBe(0o700)
    expect(await git(w.dir, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('scherff/main')
  })

  test('an existing claude folder joins additively: missing shared files arrive and local files stay', async () => {
    const w = await world()
    await publish(w, { 'projects/-a/memory/MEMORY.md': 'index\n', '.gitignore': GITIGNORE_TEXT })
    mkdirSync(join(w.dir, 'projects/-b/memory'), { recursive: true })
    writeFileSync(join(w.dir, 'settings.json'), '{"a":1}')
    writeFileSync(join(w.dir, 'history.jsonl'), 'h\n')
    writeFileSync(join(w.dir, 'projects/-b/memory/x.md'), 'local\n')
    const result = await w.repo.join({ url: w.remote }, false, false)
    expect(result.state).toBe('synced')
    expect(readFileSync(join(w.dir, 'projects/-a/memory/MEMORY.md'), 'utf8')).toBe('index\n')
    expect(readFileSync(join(w.dir, 'settings.json'), 'utf8')).toBe('{"a":1}')
    expect(readFileSync(join(w.dir, 'projects/-b/memory/x.md'), 'utf8')).toBe('local\n')
    const tracked = (await git(w.dir, 'ls-files')).split('\n')
    expect(tracked).not.toContain('settings.json')
    expect(tracked).not.toContain('projects/-b/memory/x.md')
    expect(await git(w.dir, 'status', '--porcelain', '--untracked-files=no')).toBe('')
  })

  test('a shared file that differs on both sides is kept, committed locally and reported as a conflict', async () => {
    const w = await world()
    const head = await publish(w, { 'CLAUDE.md': 'theirs\n' })
    mkdirSync(w.dir, { recursive: true })
    writeFileSync(join(w.dir, 'CLAUDE.md'), 'mine\n')
    const result = await w.repo.join({ url: w.remote }, false, false)
    expect(result).toEqual({ state: 'conflict', remote: 'scherff', branch: 'main', paths: ['CLAUDE.md'] })
    expect(readFileSync(join(w.dir, 'CLAUDE.md'), 'utf8')).toBe('mine\n')
    expect(await git(w.dir, 'rev-parse', 'HEAD~1')).toBe(head)
    expect(await git(w.dir, 'show', 'HEAD:CLAUDE.md')).toBe('mine')
    expect(await git(w.root, '--git-dir', w.remote, 'rev-parse', 'main')).toBe(head)
  })

  test('a folder tracking another remote is left alone and reported', async () => {
    const w = await world()
    const other = join(w.root, 'other.git')
    await git(w.root, 'init', '-q', '--bare', other)
    mkdirSync(w.dir, { recursive: true })
    await git(w.dir, 'init', '-q')
    await git(w.dir, 'remote', 'add', 'origin', `file://${other}`)
    const before = readFileSync(join(w.dir, '.git', 'config'), 'utf8')
    const result = await w.repo.join({ url: w.remote }, true, false)
    expect(result).toEqual({ state: 'blocked', reason: 'other_remote', remote: `file://${other}` })
    expect(readFileSync(join(w.dir, '.git', 'config'), 'utf8')).toBe(before)
    expect(existsSync(join(w.dir, 'GEMINI.md'))).toBe(false)
  })

  test('a matching remote under another name is reused', async () => {
    const w = await world()
    await publish(w, { 'CLAUDE.md': 'x\n' })
    mkdirSync(w.dir, { recursive: true })
    await git(w.dir, 'init', '-q')
    await git(w.dir, 'remote', 'add', 'origin', w.remote)
    const result = await w.repo.join({ url: w.remote }, false, false)
    expect(result).toEqual({ state: 'synced', remote: 'origin', branch: 'main' })
    expect(await git(w.dir, 'remote')).toBe('origin')
  })

  test('a local history unrelated to the source is left alone', async () => {
    const w = await world()
    await publish(w, { 'CLAUDE.md': 'x\n' })
    mkdirSync(w.dir, { recursive: true })
    await git(w.dir, 'init', '-q')
    writeFileSync(join(w.dir, 'CLAUDE.md'), 'mine\n')
    await git(w.dir, 'add', 'CLAUDE.md')
    await git(w.dir, 'commit', '-q', '-m', 'own')
    const head = await git(w.dir, 'rev-parse', 'HEAD')
    const result = await w.repo.join({ url: w.remote }, false, false)
    expect(result).toEqual({ state: 'blocked', reason: 'unrelated_history' })
    expect(await git(w.dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(join(w.dir, 'CLAUDE.md'), 'utf8')).toBe('mine\n')
  })

  test('an unreachable source is reported and nothing changes', async () => {
    const w = await world()
    const result = await w.repo.join({ url: join(w.root, 'missing.git') }, true, false)
    expect(result).toEqual({ state: 'unreachable', cause: { kind: 'not_found' } })
    expect(existsSync(join(w.dir, 'GEMINI.md'))).toBe(false)
    expect(existsSync(join(w.dir, '.gitignore'))).toBe(false)
  })

  test('a path that is a file blocks the join', async () => {
    const w = await world()
    mkdirSync(join(w.dir, '..'), { recursive: true })
    writeFileSync(w.dir, 'file')
    expect(await w.repo.join({ url: w.remote }, false, false)).toEqual({ state: 'blocked', reason: 'not_a_folder' })
    expect(readFileSync(w.dir, 'utf8')).toBe('file')
  })

  test('the hub token header is stored only in the repo config with owner-only mode', async () => {
    const w = await world()
    const header = 'Authorization: Bearer test-token'
    await w.repo.join({ url: w.remote, header }, false, false)
    expect(await git(w.dir, 'config', '--local', `http.${w.remote}.extraHeader`)).toBe(header)
    expect(statSync(join(w.dir, '.git', 'config')).mode & 0o777).toBe(0o600)
  })

  test('rules add the rules file and one reference line to CLAUDE.md and GEMINI.md', async () => {
    const w = await world()
    await publish(w, { 'CLAUDE.md': 'mine\n' })
    const result = await w.repo.join({ url: w.remote }, true, false)
    expect(result.state).toBe('synced')
    expect(readFileSync(join(w.dir, RULES_FILE), 'utf8')).toBe(rulesText(false))
    expect(readFileSync(join(w.dir, 'CLAUDE.md'), 'utf8')).toBe(`mine\n\n${RULES_REFERENCE}\n`)
    expect(readFileSync(join(w.dir, 'GEMINI.md'), 'utf8')).toBe(`${GEMINI_TEXT}\n${RULES_REFERENCE}\n`)
    await w.repo.join({ url: w.remote }, true, false)
    expect(readFileSync(join(w.dir, 'CLAUDE.md'), 'utf8')).toBe(`mine\n\n${RULES_REFERENCE}\n`)
  })
})
