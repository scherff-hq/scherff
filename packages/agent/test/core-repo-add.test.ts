import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { COMMAND_TIMEOUTS_MS, GIT_CLONE_TIMEOUT_MS, NON_RETRYABLE, type MachineFavorite } from '@scherff/protocol'
import { runGit } from '../src/index'
import { command, dataOf, errorOf, ofType, setup, type CoreSetup } from './support/core'
import { git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

const URL = 'https://github.com/o/demo.git'

async function bare() {
  const root = shortDir()
  const remote = join(root, 'demo.git')
  await git(root, 'init', '-q', '--bare', remote)
  const work = join(root, 'seed')
  await git(root, 'clone', '-q', remote, work)
  writeFileSync(join(work, 'a.txt'), 'a\n')
  await git(work, 'add', 'a.txt')
  await git(work, 'commit', '-q', '-m', 'first')
  await git(work, 'push', '-q', 'origin', 'HEAD:main')
  const repos = join(root, 'repos')
  mkdirSync(repos)
  return { root, remote, repos }
}

function addSetup(reposDir: string | undefined, remote = '/nonexistent/demo.git', gitCalls: string[][] = []) {
  const added: MachineFavorite[] = []
  const swapped: typeof runGit = (cwd, args, env, ms) => {
    gitCalls.push(args)
    return runGit(
      cwd,
      args.map((a) => (a === URL ? remote : a)),
      env,
      ms,
    )
  }
  const s: CoreSetup = setup({
    handoff: { git: swapped, configDir: () => '/c' },
    ...(reposDir === undefined ? {} : { reposDir }),
    addFavorite: (f) => {
      added.push(f)
      s.fakes.favorites.push({ ...f, repo: f.repo ?? '' })
    },
  })
  return { ...s, added, gitCalls }
}

describe('repoAdd', () => {
  test('clones into a hidden sibling with -- before the positional args, renames it into place, adds the favorite and announces it', async () => {
    const { remote, repos } = await bare()
    const s = addSetup(repos, remote)
    s.fakes.favorites.push({ label: 'old', path: '/x/old', repo: 'git@x:old.git' })
    const r = dataOf(await command(s, 'repoAdd', { label: 'demo2', repo: URL })) as { favorite: MachineFavorite }
    const path = join(repos, 'demo')
    expect(r.favorite).toEqual({ label: 'demo2', path, repo: URL })
    expect(readFileSync(join(path, 'a.txt'), 'utf8')).toBe('a\n')
    const clone = s.gitCalls.find((a) => a[0] === 'clone') ?? []
    expect(clone.slice(0, 3)).toEqual(['clone', '--', URL])
    expect(clone[3]?.startsWith(join(repos, '.demo.scherff-clone-'))).toBe(true)
    expect(readdirSync(repos)).toEqual(['demo'])
    expect(s.added).toEqual([{ label: 'demo2', path, repo: URL }])
    expect(ofType(s.received, 'favorites')).toHaveLength(1)
    expect(s.received.findIndex((m) => m.type === 'favorites')).toBeLessThan(s.received.findIndex((m) => m.type === 'result'))
  })

  test('the clone runs with the clone deadline', async () => {
    const { remote, repos } = await bare()
    const deadlines: (number | undefined)[] = []
    const timed: typeof runGit = (cwd, args, env, ms) => {
      if (args[0] === 'clone') deadlines.push(ms)
      return runGit(
        cwd,
        args.map((a) => (a === URL ? remote : a)),
        env,
        ms,
      )
    }
    const s = setup({ handoff: { git: timed, configDir: () => '/c' }, reposDir: repos, addFavorite: () => undefined })
    expect((await command(s, 'repoAdd', { label: 'demo2', repo: URL })).ok).toBe(true)
    expect(deadlines).toEqual([GIT_CLONE_TIMEOUT_MS])
  })

  test('a failed clone leaves no directory and reports the last git line', async () => {
    const { repos } = await bare()
    const s = addSetup(repos)
    const e = errorOf(await command(s, 'repoAdd', { label: 'demo2', repo: URL }))
    expect(e.code).toBe('repo_clone_failed')
    expect(e.detail?.length).toBeLessThanOrEqual(300)
    expect(e.detail).not.toContain('\n')
    expect(readdirSync(repos)).toEqual([])
    expect(s.added).toEqual([])
  })

  test('an existing clone of the same remote only becomes a favorite', async () => {
    const { repos, remote } = await bare()
    const path = join(repos, 'demo')
    await git(repos, 'clone', '-q', remote, path)
    await git(path, 'remote', 'set-url', 'origin', 'git@github.com:o/demo.git')
    const s = addSetup(repos, remote)
    expect((dataOf(await command(s, 'repoAdd', { label: 'demo2', repo: URL })) as { favorite: MachineFavorite }).favorite).toEqual({
      label: 'demo2',
      path,
      repo: URL,
    })
    expect(s.gitCalls.some((a) => a[0] === 'clone')).toBe(false)
    expect(s.added).toHaveLength(1)
  })

  test('a directory with only git init and the same origin is refused, not added', async () => {
    const { repos } = await bare()
    const path = join(repos, 'demo')
    await git(repos, 'init', '-q', path)
    await git(path, 'remote', 'add', 'origin', URL)
    const s = addSetup(repos)
    expect(errorOf(await command(s, 'repoAdd', { label: 'demo2', repo: URL }))).toEqual({ code: 'repo_other_repo', params: { path } })
    expect(s.gitCalls.some((a) => a[0] === 'clone')).toBe(false)
    expect(s.added).toEqual([])
  })

  test('an existing directory that is not a clone of that remote is refused', async () => {
    const { repos } = await bare()
    mkdirSync(join(repos, 'demo'))
    writeFileSync(join(repos, 'demo', 'x'), 'x')
    const s = addSetup(repos)
    expect(errorOf(await command(s, 'repoAdd', { label: 'demo2', repo: URL }))).toEqual({ code: 'repo_other_repo', params: { path: join(repos, 'demo') } })
    expect(s.added).toEqual([])
  })

  test('without reposDir nothing runs', async () => {
    const s = addSetup(undefined)
    expect(errorOf(await command(s, 'repoAdd', { label: 'x', repo: 'git@github.com:o/x.git' })).code).toBe('repo_no_repos_dir')
    expect(s.gitCalls).toEqual([])
    expect(s.added).toEqual([])
  })

  test('without a way to save the favorite nothing runs', async () => {
    const { repos } = await bare()
    const s = setup({ handoff: { git: runGit, configDir: () => '/c' }, reposDir: repos })
    expect(errorOf(await command(s, 'repoAdd', { label: 'x', repo: URL })).code).toBe('not_implemented')
    expect(readdirSync(repos)).toEqual([])
  })

  test('a label already used on this machine is refused', async () => {
    const { repos } = await bare()
    const s = addSetup(repos)
    expect(errorOf(await command(s, 'repoAdd', { label: 'demo', repo: URL }))).toEqual({ code: 'repo_label_taken', params: { label: 'demo' } })
    expect(s.gitCalls).toEqual([])
  })

  test('a clone path that is already a favorite under another label is refused', async () => {
    const { repos } = await bare()
    const s = addSetup(repos)
    s.fakes.favorites = [{ label: 'mine', path: join(repos, 'demo'), repo: 'git@x:other.git' }]
    expect(errorOf(await command(s, 'repoAdd', { label: 'fresh', repo: URL })).code).toBe('repo_label_taken')
    expect(s.gitCalls).toEqual([])
  })

  test('anything but a GitHub address is refused before git runs', async () => {
    const { repos, remote } = await bare()
    const s = addSetup(repos)
    for (const repo of [
      '-o',
      '../x/..',
      'git@github.com:o/..',
      'git@github.com:o/.hidden',
      'https://github.com/o/-x',
      `file://${remote}`,
      remote,
      'https://evil.com/a/b',
      'git@gitlab.com:o/x.git',
    ]) {
      expect(errorOf(await command(s, 'repoAdd', { label: 'z', repo })).code).toBe('repo_invalid_address')
    }
    expect(s.gitCalls).toEqual([])
  })

  test('adds run one after another', async () => {
    const { remote, repos } = await bare()
    const s = addSetup(repos, remote)
    const one = command(s, 'repoAdd', { label: 'one', repo: URL })
    const two = command(s, 'repoAdd', { label: 'two', repo: URL })
    expect((await one).ok).toBe(true)
    expect(errorOf(await two).code).toBe('repo_label_taken')
    expect(s.added.map((f) => f.label)).toEqual(['one'])
  })

  test('repoAdd waits up to ten minutes and is never retried', () => {
    expect(COMMAND_TIMEOUTS_MS.repoAdd).toBe(600_000)
    expect(NON_RETRYABLE.has('repoAdd')).toBe(true)
  })
})
