import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runGit, type AgentCoreDeps, type RunGit } from '../../src/index'
import { git } from './git'
import { setup, type CoreSetup } from './core'

export const real = (): Partial<AgentCoreDeps> => ({ handoff: { git: runGit, configDir: () => '/c' } })

export const withGit = (run: RunGit): Partial<AgentCoreDeps> => ({ handoff: { git: run, configDir: () => '/c' } })

export function favoriteSetup(paths: string[], over: Partial<AgentCoreDeps> = real()): CoreSetup {
  return setup(over, (f) => {
    f.favorites = paths.map((path, i) => ({ label: `fav${String(i)}`, path, repo: 'x' }))
    f.sessions = []
  })
}

export async function snapshotFromA(a: string) {
  writeFileSync(join(a, 'one.txt'), 'from a\n')
  writeFileSync(join(a, 'two.txt'), 'two from a\n')
  await git(a, 'add', 'two.txt')
  const tree = await git(a, 'write-tree')
  const sha = await git(a, 'commit-tree', tree, '-p', 'HEAD', '-m', 'snap')
  await git(a, 'push', '-q', 'origin', `${sha}:refs/heads/scherff/wip/other/main`)
  await git(a, 'reset', '-q', '--hard')
  return { branch: 'main', sha, wip: true, refs: ['scherff/wip/other/main'] }
}

export async function remoteRefs(remote: string): Promise<string[]> {
  return (await git(remote, 'for-each-ref', '--format=%(refname)', 'refs/heads/scherff')).split('\n').filter(Boolean)
}

export const SRV_TARGET = { sha: 'a'.repeat(40), wip: true, refs: ['scherff/wip/srv/main'] }

export function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { wait, open }
}
