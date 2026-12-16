import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { GIT_NET_TIMEOUT_MS } from '@scherff/protocol'
import { sameRemote } from '../git/remote'
import { AgentFailure } from '../util/failure'
import type { RunGit } from '../git/run-git'
import { DEFAULT_BRANCH, GEMINI_FILE, RULES_FILE, SCHERFF_REMOTE, SHARED_PATHSPECS, commitMessage, type CommitKind } from './memory-text'
import { SECRET_SCAN_MAX_BYTES, hasSecret } from './secret-scan'
import {
  clearMark,
  dirtyPaths,
  foreignHistory,
  foreignOf,
  foreignStaged,
  isBusy,
  listZ,
  pathClashes,
  readMark,
  splitZ,
  treeOf,
  writeMark,
} from './memory-guard'
import { classifyGitFailure, type UnreachableCause } from './memory-unreachable'
import { ensureRulesReference, seedFiles } from './seed'

export const MEMORY_NET_TIMEOUT_MS = GIT_NET_TIMEOUT_MS
export const MEMORY_DIR_MODE = 0o700
export const MEMORY_CONFIG_MODE = 0o600
export const CHECKOUT_PATH_CHUNK = 200
export const PUSH_ATTEMPTS = 2
export const BUSY_DETAIL = 'the memory folder is busy with another git operation'
export const WIDEN_PROBES: readonly string[] = [GEMINI_FILE, RULES_FILE, 'skills/', 'agents/', 'commands/']
export const SHARED_PROBES: readonly string[] = ['CLAUDE.md', GEMINI_FILE, RULES_FILE, 'runbooks/', 'skills/', 'agents/', 'commands/', 'projects/']

export interface RepoSource {
  url: string
  header?: string
}

export interface MemoryRepoOptions {
  dir: string
  git: RunGit
  machine: string
  netTimeoutMs: number
}

export type SyncResult =
  | { state: 'synced'; secretPaths: string[] }
  | { state: 'conflict'; paths: string[]; secretPaths: string[] }
  | { state: 'busy'; secretPaths: string[] }
  | { state: 'unreachable'; secretPaths: string[]; cause: UnreachableCause }
  | { state: 'error'; reason: 'push_failed'; secretPaths: string[] }
  | { state: 'blocked'; reason: 'foreign_staged' | 'unshared_history' | 'unshared_files'; paths: string[]; secretPaths: string[] }

export type JoinBlock = 'other_remote' | 'unrelated_history' | 'not_a_folder' | 'foreign_staged' | 'unshared_history' | 'unshared_files' | 'path_clash'

export type JoinResult =
  | { state: 'synced'; remote: string; branch: string }
  | { state: 'conflict'; remote: string; branch: string; paths: string[] }
  | { state: 'blocked'; reason: JoinBlock; remote?: string; paths?: string[] }
  | { state: 'unreachable'; cause: UnreachableCause }

type Reconciled = { step: 'ok' } | { step: 'unreachable'; cause: UnreachableCause } | { step: 'conflict' | 'foreign'; paths: string[] }

export interface Staged {
  held: string[]
  foreign: string[]
  busy?: true
}

const LITERAL_PREFIX = ':(literal)'
const USERINFO = /^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i

function stripUserinfo(url: string): string {
  return url.replace(USERINFO, '$1')
}

export class MemoryRepo {
  constructor(private options: MemoryRepoOptions) {}

  async join(source: RepoSource, rules: boolean, jobs: boolean): Promise<JoinResult> {
    const { dir } = this.options
    if (existsSync(dir) && !statSync(dir).isDirectory()) return { state: 'blocked', reason: 'not_a_folder' }
    mkdirSync(dir, { recursive: true, mode: MEMORY_DIR_MODE })
    if (!(await this.isOwnWorkTree())) await this.run(['init', '-q', `--initial-branch=${DEFAULT_BRANCH}`])
    const found = await this.findRemote(source.url)
    if (found.state === 'blocked') return found
    const remote = found.name
    if (found.added) await this.run(['remote', 'add', '--', SCHERFF_REMOTE, source.url])
    if (source.header !== undefined) {
      await this.run(['config', `http.${source.url}.extraHeader`, source.header])
      chmodSync(join(dir, '.git', 'config'), MEMORY_CONFIG_MODE)
    }
    const branch = await this.remoteBranch(remote)
    if ('cause' in branch) return { state: 'unreachable', cause: branch.cause }
    const result = branch.empty ? await this.joinEmpty(remote, branch.name, rules, jobs) : await this.joinExisting(remote, branch.name)
    if (result.state === 'synced' || result.state === 'conflict') this.finishFiles(rules, jobs)
    if (result.state === 'synced') return this.keepMarkedConflict(result)
    return result
  }

  private keepMarkedConflict(result: Extract<JoinResult, { state: 'synced' }>): JoinResult {
    const marked = readMark(this.options.dir)
    return marked === undefined ? result : { ...result, state: 'conflict', paths: marked }
  }

  private step() {
    return (args: string[], timeoutMs?: number) => this.run(args, timeoutMs)
  }

  private run(args: string[], timeoutMs?: number) {
    return this.options.git(this.options.dir, args, undefined, timeoutMs)
  }

  private async isOwnWorkTree(): Promise<boolean> {
    const inside = await this.run(['rev-parse', '--is-inside-work-tree'])
    if (inside.code !== 0) return false
    const top = await this.run(['rev-parse', '--show-toplevel'])
    if (top.code !== 0) return false
    return realpathSync(top.out.trim()) === realpathSync(this.options.dir)
  }

  private async findRemote(url: string): Promise<{ state: 'ok'; name: string; added: boolean } | { state: 'blocked'; reason: 'other_remote'; remote: string }> {
    const list = await this.run(['remote'])
    const names = list.code === 0 ? list.out.split('\n').filter((n) => n.trim() !== '') : []
    let firstUrl: string | undefined
    for (const name of names) {
      const got = await this.run(['remote', 'get-url', name])
      if (got.code !== 0) continue
      const existing = got.out.trim()
      if (sameRemote(existing, url)) return { state: 'ok', name, added: false }
      firstUrl ??= existing
    }
    if (firstUrl !== undefined) return { state: 'blocked', reason: 'other_remote', remote: stripUserinfo(firstUrl) }
    return { state: 'ok', name: SCHERFF_REMOTE, added: true }
  }

  private async remoteBranch(remote: string): Promise<{ name: string; empty: boolean } | { cause: UnreachableCause }> {
    const timeout = this.options.netTimeoutMs
    const head = await this.run(['ls-remote', '--symref', remote, 'HEAD'], timeout)
    if (head.code !== 0) return { cause: classifyGitFailure(head) }
    const heads = await this.run(['ls-remote', '--heads', remote], timeout)
    if (heads.code !== 0) return { cause: classifyGitFailure(heads) }
    const names = heads.out
      .split('\n')
      .map((l) => /\trefs\/heads\/(.+)$/.exec(l)?.[1])
      .filter((n): n is string => n !== undefined)
    const symref = /^ref: refs\/heads\/(\S+)\tHEAD/m.exec(head.out)?.[1]
    if (names.length === 0) return { name: symref ?? DEFAULT_BRANCH, empty: true }
    const wanted = symref ?? DEFAULT_BRANCH
    return { name: names.includes(wanted) ? wanted : (names[0] ?? wanted), empty: false }
  }

  private async hasCommit(): Promise<boolean> {
    return (await this.run(['rev-parse', '--verify', '-q', 'HEAD'])).code === 0
  }

  private async sharedChanges(): Promise<string[]> {
    const listed = await this.run(['ls-files', '-z', '--others', '--modified', '--deleted', '--exclude-standard', '--', '.gitignore', ...SHARED_PATHSPECS])
    return [...new Set(splitZ(listed.out))]
  }

  private looksSecret(path: string): boolean {
    const full = join(this.options.dir, path)
    if (!existsSync(full)) return false
    const size = statSync(full).size
    if (size > SECRET_SCAN_MAX_BYTES) return false
    const buffer = Buffer.alloc(size)
    const fd = openSync(full, 'r')
    try {
      readSync(fd, buffer, 0, size, 0)
    } finally {
      closeSync(fd)
    }
    if (buffer.includes(0)) return false
    return hasSecret(buffer.toString('utf8'))
  }

  private async identity(): Promise<string[]> {
    const email = await this.run(['config', 'user.email'])
    if (email.code === 0 && email.out.trim() !== '') return []
    return ['-c', 'user.name=Scherff', '-c', `user.email=scherff@${this.options.machine}.invalid`]
  }

  private async stage(kind: CommitKind, paths: readonly string[]): Promise<Staged> {
    if (await isBusy(this.options.dir, this.step())) return { held: [], foreign: [], busy: true }
    const foreign = await foreignStaged(this.step())
    if (foreign.length > 0) return { held: [], foreign }
    for (let i = 0; i < paths.length; i += CHECKOUT_PATH_CHUNK)
      await this.run(['add', '-A', '--ignore-errors', '--', ...paths.slice(i, i + CHECKOUT_PATH_CHUNK).map((p) => `${LITERAL_PREFIX}${p}`)])
    const held: string[] = []
    const unborn = !(await this.hasCommit())
    for (const path of splitZ((await this.run(['diff', '--cached', '--name-only', '-z'])).out)) {
      if (!this.looksSecret(path)) continue
      await this.run(unborn ? ['rm', '-q', '--cached', '--', `${LITERAL_PREFIX}${path}`] : ['restore', '--staged', '--', `${LITERAL_PREFIX}${path}`])
      held.push(path)
    }
    const staged = await this.run(['diff', '--cached', '--quiet'])
    if (staged.code !== 0) {
      const identity = await this.identity()
      await this.run([...identity, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', commitMessage(kind, this.options.machine)])
    }
    return { held, foreign: [] }
  }

  async stageAndCommit(kind: CommitKind): Promise<Staged> {
    return this.stage(kind, await this.sharedChanges())
  }

  async missingShared(): Promise<string[]> {
    const missing: string[] = []
    for (const probe of SHARED_PROBES) {
      const path = probe.endsWith('/') ? `${probe}${probe === 'projects/' ? 'x/memory/' : ''}x` : probe
      const ignored = await this.run(['check-ignore', '-q', '--no-index', '--', path])
      if (ignored.code !== 0) continue
      missing.push(probe === 'projects/' ? 'projects/*/memory/' : probe)
    }
    return missing
  }

  private async remoteHead(remote: string, branch: string): Promise<string | undefined> {
    const got = await this.run(['rev-parse', '--verify', '-q', `refs/remotes/${remote}/${branch}`])
    return got.code === 0 ? got.out.trim() : undefined
  }

  private async changedSince(base: string, ref: string): Promise<string[]> {
    return splitZ((await this.run(['diff', '--name-only', '-z', base, ref])).out)
  }

  private async integrate(head: string, held: readonly string[]): Promise<string[] | undefined> {
    const base = (await this.run(['merge-base', 'HEAD', head])).out.trim()
    const mine = new Set([...(await this.changedSince(base, 'HEAD')), ...held])
    const theirs = await this.changedSince(base, head)
    const identity = await this.identity()
    const plain = [...identity, '-c', 'commit.gpgsign=false']
    const done =
      held.length === 0
        ? await this.run([...plain, 'rebase', '--no-autostash', '-q', head])
        : await this.run([...plain, 'merge', '--no-autostash', '-q', '-m', commitMessage('sync', this.options.machine), head])
    if (done.code === 0) return undefined
    if (held.length === 0) await this.run(['rebase', '--abort'])
    else if (existsSync(join(this.options.dir, '.git', 'MERGE_HEAD'))) await this.run(['merge', '--abort'])
    const paths = theirs.filter((p) => mine.has(p))
    return paths.length > 0 ? paths : [...held]
  }

  private async reconcile(remote: string, branch: string, held: readonly string[]): Promise<Reconciled> {
    const fetched = await this.run(['fetch', '-q', remote], this.options.netTimeoutMs)
    if (fetched.code !== 0) return { step: 'unreachable', cause: classifyGitFailure(fetched) }
    const head = await this.remoteHead(remote, branch)
    if (head === undefined) return { step: 'ok' }
    if ((await this.run(['merge-base', '--is-ancestor', head, 'HEAD'])).code === 0) return { step: 'ok' }
    const paths = foreignOf(await treeOf(this.step(), head))
    if (paths.length > 0) return { step: 'foreign', paths }
    const conflict = await this.integrate(head, held)
    return conflict === undefined ? { step: 'ok' } : { step: 'conflict', paths: conflict }
  }

  private async unpushed(remote: string, branch: string): Promise<boolean> {
    const head = await this.remoteHead(remote, branch)
    if (head === undefined) return true
    const counted = await this.run(['rev-list', '--count', `${head}..HEAD`])
    return counted.code !== 0 || Number(counted.out.trim()) > 0
  }

  private async unsharedHistory(remote: string, branch: string): Promise<string[]> {
    const head = await this.remoteHead(remote, branch)
    return foreignHistory(this.step(), head === undefined ? 'HEAD' : `${head}..HEAD`)
  }

  async sync(remote: string, branch: string): Promise<SyncResult> {
    const { held, foreign, busy } = await this.stageAndCommit('sync')
    if (busy === true) return { state: 'busy', secretPaths: [] }
    if (foreign.length > 0) return { state: 'blocked', reason: 'foreign_staged', paths: foreign, secretPaths: held }
    const dirty = await dirtyPaths(this.step())
    if (dirty === undefined || dirty.some((p) => !held.includes(p))) return { state: 'busy', secretPaths: held }
    for (let attempt = 0; attempt < PUSH_ATTEMPTS; attempt++) {
      const step = await this.reconcile(remote, branch, dirty)
      if (step.step === 'unreachable') return { state: 'unreachable', secretPaths: held, cause: step.cause }
      if (step.step === 'foreign') return { state: 'blocked', reason: 'unshared_files', paths: step.paths, secretPaths: held }
      if (step.step === 'conflict') return this.conflicted(step.paths, held)
      if (!(await this.unpushed(remote, branch))) return { state: 'synced', secretPaths: held }
      const history = await this.unsharedHistory(remote, branch)
      if (history.length > 0) return { state: 'blocked', reason: 'unshared_history', paths: history, secretPaths: held }
      const pushed = await this.run(['push', '-q', remote, `HEAD:refs/heads/${branch}`], this.options.netTimeoutMs)
      if (pushed.code === 0) return { state: 'synced', secretPaths: held }
    }
    return { state: 'error', reason: 'push_failed', secretPaths: held }
  }

  private conflicted(paths: string[], secretPaths: string[]): SyncResult {
    writeMark(this.options.dir, paths)
    return { state: 'conflict', paths, secretPaths }
  }

  async conflictCleared(remote: string, branch: string): Promise<boolean> {
    if (await isBusy(this.options.dir, this.step())) return false
    const fetched = await this.run(['fetch', '-q', remote], this.options.netTimeoutMs)
    if (fetched.code !== 0) return false
    const head = await this.remoteHead(remote, branch)
    if (head === undefined) return false
    if ((await this.run(['merge-base', '--is-ancestor', head, 'HEAD'])).code !== 0) return false
    if (await this.unpushed(remote, branch)) return false
    clearMark(this.options.dir)
    return true
  }

  async widen(): Promise<string[]> {
    const wanted = new Set(WIDEN_PROBES)
    const added = (await this.missingShared()).filter((p) => wanted.has(p))
    if (added.length === 0) return []
    if (await isBusy(this.options.dir, this.step())) throw new AgentFailure('memory_busy')
    const file = join(this.options.dir, '.gitignore')
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const lead = existing === '' || existing.endsWith('\n') ? '' : '\n'
    appendFileSync(file, `${lead}${added.map((p) => `!/${p}`).join('\n')}\n`)
    await this.stageAndCommit('widen')
    return added
  }

  async handover(url: string, branch: string): Promise<void> {
    const timeout = this.options.netTimeoutMs
    const listed = await this.run(['ls-remote', '--heads', '--', url], timeout)
    if (listed.code !== 0) throw new AgentFailure('memory_no_access')
    const ref = `refs/heads/${branch}`
    let range = 'HEAD'
    if (listed.out.split('\n').some((l) => l.endsWith(`\t${ref}`))) {
      const fetched = await this.run(['fetch', '-q', '--', url, branch], timeout)
      if (fetched.code !== 0) throw new AgentFailure('memory_no_access')
      if ((await this.run(['merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD'])).code !== 0) throw new AgentFailure('memory_unrelated_history')
      range = 'FETCH_HEAD..HEAD'
    }
    const history = await foreignHistory(this.step(), range)
    if (history.length > 0) throw new AgentFailure('memory_unshared_history', { paths: history.slice(0, 5).join(', ') })
    const pushed = await this.run(['push', '-q', '--', url, `HEAD:${ref}`], timeout)
    if (pushed.code !== 0) throw new AgentFailure('memory_no_access')
  }

  async switchRemote(from: string, to: string): Promise<boolean> {
    if (!existsSync(join(this.options.dir, '.git'))) return false
    const list = await this.run(['remote'])
    const names = list.code === 0 ? list.out.split('\n').filter((n) => n.trim() !== '') : []
    for (const name of names) {
      const got = await this.run(['remote', 'get-url', name])
      if (got.code !== 0 || !sameRemote(got.out.trim(), from)) continue
      await this.run(['remote', 'set-url', '--', name, to])
      await this.run(['config', '--unset-all', `http.${from}.extraHeader`])
      return true
    }
    return false
  }

  private async setUpstream(remote: string, branch: string): Promise<void> {
    await this.run(['branch', `--set-upstream-to=${remote}/${branch}`])
  }

  private async joinEmpty(remote: string, branch: string, rules: boolean, jobs: boolean): Promise<JoinResult> {
    if (!(await this.hasCommit())) {
      seedFiles(this.options.dir, { gitignore: true, rules, jobs })
      const { foreign, busy } = await this.stage('seed', await this.sharedChanges())
      if (busy === true) return { state: 'unreachable', cause: { kind: 'other', detail: BUSY_DETAIL } }
      if (foreign.length > 0) return { state: 'blocked', reason: 'foreign_staged', paths: foreign }
    }
    const history = await foreignHistory(this.step(), 'HEAD')
    if (history.length > 0) return { state: 'blocked', reason: 'unshared_history', paths: history }
    const pushed = await this.run(['push', '-q', remote, `HEAD:refs/heads/${branch}`], this.options.netTimeoutMs)
    if (pushed.code !== 0) return { state: 'unreachable', cause: classifyGitFailure(pushed) }
    await this.setUpstream(remote, branch)
    return { state: 'synced', remote, branch }
  }

  private async joinExisting(remote: string, branch: string): Promise<JoinResult> {
    const fetched = await this.run(['fetch', '-q', remote], this.options.netTimeoutMs)
    if (fetched.code !== 0) return { state: 'unreachable', cause: classifyGitFailure(fetched) }
    const tracking = `refs/remotes/${remote}/${branch}`
    const remotePaths = await treeOf(this.step(), tracking)
    const foreign = foreignOf(remotePaths)
    if (foreign.length > 0) return { state: 'blocked', reason: 'unshared_files', paths: foreign }
    if (await this.hasCommit()) {
      const base = await this.run(['merge-base', 'HEAD', tracking])
      if (base.code !== 0) return { state: 'blocked', reason: 'unrelated_history' }
      await this.setUpstream(remote, branch)
      return { state: 'synced', remote, branch }
    }
    const clashes = pathClashes(this.options.dir, remotePaths)
    if (clashes.length > 0) return { state: 'blocked', reason: 'path_clash', paths: clashes }
    await this.run(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
    await this.run(['update-ref', `refs/heads/${branch}`, tracking])
    await this.run(['read-tree', tracking])
    const deleted = await listZ(this.step(), ['ls-files', '--deleted', '-z'])
    for (let i = 0; i < deleted.length; i += CHECKOUT_PATH_CHUNK) await this.run(['checkout-index', '-u', '--', ...deleted.slice(i, i + CHECKOUT_PATH_CHUNK)])
    const differing = await listZ(this.step(), ['diff', '--name-only', '-z', '--', ...SHARED_PATHSPECS])
    await this.setUpstream(remote, branch)
    if (differing.length === 0) return { state: 'synced', remote, branch }
    await this.stage('join', differing)
    writeMark(this.options.dir, differing)
    return { state: 'conflict', remote, branch, paths: differing }
  }

  private finishFiles(rules: boolean, jobs: boolean): void {
    const { dir } = this.options
    seedFiles(dir, { gitignore: false, rules, jobs })
    if (rules) {
      ensureRulesReference(join(dir, 'CLAUDE.md'))
      ensureRulesReference(join(dir, GEMINI_FILE))
    }
  }
}
