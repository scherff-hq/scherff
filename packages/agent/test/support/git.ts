import { setDefaultTimeout } from 'bun:test'
import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runGit, type GitResult, type RunGit } from '../../src/index'
import { shortDir } from './sessions'

export const REAL_GIT_TEST_TIMEOUT_MS = 60_000

export function allowRealGitTime(): void {
  setDefaultTimeout(REAL_GIT_TEST_TIMEOUT_MS)
}

export const SID = '0f8fad5b-d9cb-469f-a165-70867728950e'
export const SID8 = SID.slice(0, 8)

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

export interface RepoPair {
  root: string
  remote: string
  a: string
  b: string
}

export async function repos(): Promise<RepoPair> {
  const root = realpathSync(shortDir())
  const remote = join(root, 'remote.git')
  await git(root, 'init', '-q', '--bare', remote)
  const a = join(root, 'a')
  const b = join(root, 'b')
  await git(root, 'clone', '-q', remote, a)
  writeFileSync(join(a, 'one.txt'), 'one\n')
  await git(a, 'add', 'one.txt')
  await git(a, 'commit', '-q', '-m', 'first')
  await git(a, 'push', '-q', 'origin', 'HEAD:main')
  await git(root, 'clone', '-q', remote, b)
  return { root, remote, a, b }
}

export interface GitCall {
  cwd: string
  args: string[]
  env: Record<string, string> | undefined
  timeoutMs: number | undefined
}

export interface FakeRepo {
  repo: boolean
  status: string
  head?: string
  branch?: string
  remote?: string
  pushed?: boolean
  localBranches?: Record<string, string>
  originBranches?: Record<string, string>
  known?: string[]
  untracked?: string[]
  fetchFails?: boolean
  diverged?: boolean
}

const okOut = (out = ''): GitResult => ({ code: 0, out })
const fail = (out = 'fatal'): GitResult => ({ code: 128, out })

export function fakeGit(repoMap: Record<string, FakeRepo>, calls: GitCall[]): RunGit {
  return (cwd, args, env, timeoutMs) => {
    calls.push({ cwd, args, env, timeoutMs })
    return Promise.resolve(answer(repoMap[cwd], cwd, args))
  }
}

function lines(items: string[], end: string): string {
  return items.map((item) => `${item}${end}`).join('')
}

function answer(r: FakeRepo | undefined, cwd: string, args: string[]): GitResult {
  if (!r?.repo) return fail('not a git repository')
  const line = (args[0] === '--no-optional-locks' ? args.slice(1) : args).join(' ')
  return exactAnswer(r, cwd, line) ?? verbAnswer(r, args) ?? refAnswer(r, args) ?? fail(`unexpected git ${line}`)
}

function exactAnswer(r: FakeRepo, cwd: string, line: string): GitResult | undefined {
  const exact: Record<string, () => GitResult> = {
    'rev-parse --is-inside-work-tree': () => okOut('true\n'),
    'status --porcelain': () => okOut(r.status),
    'status --porcelain --untracked-files=no': () =>
      okOut(
        lines(
          r.status.split('\n').filter((l) => l.trim() && !l.startsWith('??')),
          '\n',
        ),
      ),
    'ls-files --others --exclude-standard': () => okOut(lines(r.untracked ?? [], '\n')),
    'ls-files --others --exclude-standard -z': () => okOut(lines(r.untracked ?? [], '\0')),
    'ls-files --others --ignored --exclude-standard --directory -z': () => okOut(),
    'rev-parse --verify -q HEAD': () => (r.head ? okOut(`${r.head}\n`) : fail()),
    'symbolic-ref --short -q HEAD': () => (r.branch ? okOut(`${r.branch}\n`) : fail()),
    'remote get-url origin': () => (r.remote ? okOut(`${r.remote}\n`) : fail()),
    'rev-parse --git-path index': () => okOut('.git/index\n'),
    'write-tree': () => okOut('tree0001\n'),
    'rev-parse --show-toplevel': () => okOut(`${cwd}\n`),
  }
  return exact[line]?.()
}

function verbAnswer(r: FakeRepo, args: string[]): GitResult | undefined {
  const verb = args[0] ?? ''
  if (verb === 'fetch' && r.fetchFails === true) return fail('could not read from remote')
  if (verb === 'merge-base') return r.diverged === true ? { code: 1, out: '' } : okOut()
  if (verb === 'for-each-ref') return okOut(r.pushed === true ? 'refs/remotes/origin/main\n' : '')
  if (verb === 'commit-tree') return okOut('wip0000000000000000000000000000000000001\n')
  if (['add', 'push', 'fetch', 'checkout', 'merge'].includes(verb)) return okOut()
  return undefined
}

function refAnswer(r: FakeRepo, args: string[]): GitResult | undefined {
  const ref = args[3] ?? ''
  if (args[0] !== 'rev-parse') return undefined
  if (ref.startsWith('refs/remotes/origin/')) return lookup(r.originBranches, ref.slice('refs/remotes/origin/'.length).replace(/\^\{commit\}$/, ''))
  if (ref.startsWith('refs/heads/')) return lookup(r.localBranches, ref.slice('refs/heads/'.length))
  if (!ref.endsWith('^{commit}')) return undefined
  const sha = ref.replace(/\^\{commit\}$/, '')
  return r.known?.includes(sha) === true ? okOut(`${sha}\n`) : fail()
}

function lookup(map: Record<string, string> | undefined, key: string): GitResult {
  const sha = map?.[key]
  return sha === undefined ? fail() : okOut(`${sha}\n`)
}
