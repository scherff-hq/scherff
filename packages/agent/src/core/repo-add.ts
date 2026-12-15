import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { GIT_CLONE_TIMEOUT_MS, type CommandArgs, type MachineFavorite } from '@scherff/protocol'
import { githubRepoName, sameRemote } from '../git/remote'
import type { RunGit } from '../git/run-git'
import { AgentFailure } from '../util/failure'
import type { CoreContext } from './context'
import { canonical } from './paths'

const MAX_CLONE_DETAIL = 300

export class RepoAdder {
  private last: Promise<void> = Promise.resolve()

  constructor(
    private readonly ctx: CoreContext,
    private readonly git: () => RunGit,
    private readonly announce: () => boolean,
  ) {}

  add(args: CommandArgs<'repoAdd'>): Promise<{ favorite: MachineFavorite }> {
    const run = this.last.then(() => this.addNow(args))
    this.last = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async addNow(args: CommandArgs<'repoAdd'>): Promise<{ favorite: MachineFavorite }> {
    const root = this.ctx.deps.reposDir
    if (root === undefined) throw new AgentFailure('repo_no_repos_dir')
    if (!this.ctx.deps.addFavorite) throw new AgentFailure('not_implemented', { command: 'repoAdd' })
    const git = this.git()
    const name = githubRepoName(args.repo)
    if (name === undefined) throw new AgentFailure('repo_invalid_address')
    const path = join(root, name)
    const real = canonical(path)
    if (this.ctx.deps.favorites().some((f) => f.label === args.label || canonical(f.path) === real))
      throw new AgentFailure('repo_label_taken', { label: args.label })
    if (existsSync(path)) await checkClone(git, path, args.repo)
    else await this.cloneInto(git, root, name, args.repo, path)
    const favorite = { label: args.label, path, repo: args.repo }
    this.ctx.deps.addFavorite(favorite)
    this.announce()
    return { favorite }
  }

  private async cloneInto(git: RunGit, root: string, name: string, repo: string, path: string): Promise<void> {
    mkdirSync(root, { recursive: true })
    const tmp = join(root, `.${name}.scherff-clone-${this.ctx.newId()}`)
    try {
      const r = await git(root, ['clone', '--', repo, tmp], undefined, GIT_CLONE_TIMEOUT_MS)
      if (r.code !== 0) throw new AgentFailure('repo_clone_failed', undefined, (r.out.trim().split('\n').pop() ?? '').slice(0, MAX_CLONE_DETAIL))
      if (existsSync(path)) throw new AgentFailure('repo_other_repo', { path })
      renameSync(tmp, path)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
}

async function checkClone(git: RunGit, path: string, repo: string): Promise<void> {
  const top = await git(path, ['rev-parse', '--show-toplevel'])
  const inside = top.code === 0 && canonical(top.out.trim()) === canonical(path)
  const head = inside ? await git(path, ['rev-parse', '--verify', '-q', 'HEAD']) : undefined
  const origin = head?.code === 0 ? await git(path, ['remote', 'get-url', 'origin']) : undefined
  if (origin?.code !== 0 || !sameRemote(origin.out.trim(), repo)) throw new AgentFailure('repo_other_repo', { path })
}
