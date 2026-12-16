import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runGit } from '@scherff/agent'
import { shortDir } from '../../packages/agent/test/support/sessions'

process.env.GIT_AUTHOR_NAME = 'Test'
process.env.GIT_AUTHOR_EMAIL = 't@example.com'
process.env.GIT_COMMITTER_NAME = 'Test'
process.env.GIT_COMMITTER_EMAIL = 't@example.com'
process.env.GIT_CONFIG_GLOBAL = '/dev/null'
process.env.GIT_CONFIG_NOSYSTEM = '1'

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await runGit(cwd, ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args])
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`)
  return r.out.trim()
}

export interface Repos {
  root: string
  remote: string
  mac: string
  srv: string
}

export async function repos(): Promise<Repos> {
  const root = realpathSync(shortDir())
  const remote = join(root, 'remote.git')
  mkdirSync(remote)
  await git(root, 'init', '-q', '--bare', remote)
  const mac = join(root, 'mac-demo')
  const srv = join(root, 'srv-demo')
  await git(root, 'clone', '-q', remote, mac)
  writeFileSync(join(mac, 'app.txt'), 'v1\n')
  await git(mac, 'add', 'app.txt')
  await git(mac, 'commit', '-q', '-m', 'first')
  await git(mac, 'push', '-q', 'origin', 'HEAD:main')
  await git(root, 'clone', '-q', remote, srv)
  return { root, remote, mac, srv }
}
