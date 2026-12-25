import { userInfo } from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import { basename, join } from 'node:path'
import { MEMORY_BLOCKERS_MAX, MEMORY_LIST_MAX, type CommandArgs, type MemorySettings, type MemoryStatus, type MemoryUnreachable } from '@scherff/protocol'
import { SHARED_ENTRIES } from '../accounts/accounts'
import type { RunGit } from '../git/run-git'
import type { Clock } from '../util/clock'
import { AgentFailure } from '../util/failure'
import { SKILLS_DIR, agentsSkillsDir, linkSkills } from './skills-link'
import { type UnreachableCause } from './memory-unreachable'
import { MemoryRepo, type JoinResult, type RepoSource, type SyncResult } from './memory-repo'
import { GEMINI_FILE, MEMORY_DIR_NAME, conflictNote } from './memory-text'
import { CODEX_ACCOUNT_ID, CODEX_DIR, CODEX_FILE, GEMINI_ACCOUNT_ID, GEMINI_DIR, moveAndLink, wireClaudeAccount, wireCodex, wireGemini } from './wiring'

export const MEMORY_PUSH_DEBOUNCE_MS = 10_000
export const MEMORY_STALL_ROUNDS = 3

function osUser(): string {
  try {
    return userInfo().username
  } catch {
    return process.env.USER ?? ''
  }
}

export function hubRepoUrl(hubUrl: string): string {
  const http = hubUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '')
  return `${http}/memory.git`
}

export interface MemoryServiceDeps {
  userHome: string
  machine: string
  hubUrl: string
  token: string
  git: RunGit
  clock: Clock
  netTimeoutMs: number
  claudeAccounts(): { id: string; dir: string }[]
  geminiConfigured(): boolean
  codexConfigured(): boolean
  send(status: MemoryStatus): void
  onError(e: unknown): void
}

interface Joined {
  remote: string
  branch: string
}

type Active = Exclude<MemorySettings['source'], { kind: 'off' }>

export class MemoryService {
  private settings: MemorySettings | null = null
  private generation = 0
  private chain: Promise<unknown> = Promise.resolve()
  private timer: unknown
  private syncQueued = false
  private repo: MemoryRepo | undefined
  private joined: Joined | undefined
  private current: MemoryStatus
  private busyRounds = 0

  constructor(private readonly deps: MemoryServiceDeps) {
    this.current = this.blank('off')
  }

  private get dir(): string {
    return join(this.deps.userHome, MEMORY_DIR_NAME)
  }

  private blank(state: MemoryStatus['state']): MemoryStatus {
    return { state, folder: this.dir, conflictPaths: [], secretPaths: [], missingShared: [], blockedPaths: [], blockers: [], skillBlockers: [] }
  }

  private source(): Active | undefined {
    const source = this.settings?.source
    return source === undefined || source.kind === 'off' ? undefined : source
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private enqueueQuiet(fn: () => Promise<void>): void {
    this.enqueue(fn).catch((e: unknown) => {
      this.deps.onError(e)
    })
  }

  private publish(next: MemoryStatus): void {
    const capped = {
      ...next,
      conflictPaths: next.conflictPaths.slice(0, MEMORY_LIST_MAX),
      secretPaths: next.secretPaths.slice(0, MEMORY_LIST_MAX),
      missingShared: next.missingShared.slice(0, MEMORY_LIST_MAX),
      blockedPaths: next.blockedPaths.slice(0, MEMORY_LIST_MAX),
      blockers: next.blockers.slice(0, MEMORY_BLOCKERS_MAX),
      skillBlockers: next.skillBlockers.slice(0, MEMORY_BLOCKERS_MAX),
    }
    if (capped.state !== 'unreachable') delete capped.unreachable
    this.current = capped
    this.deps.send(capped)
  }

  status(): MemoryStatus {
    return this.current
  }

  apply(settings: MemorySettings | null): void {
    if (settings !== null && isDeepStrictEqual(settings, this.settings)) {
      this.deps.send(this.current)
      return
    }
    this.generation += 1
    const generation = this.generation
    this.settings = settings
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer)
    this.timer = undefined
    this.syncQueued = false
    this.repo = undefined
    this.joined = undefined
    const source = this.source()
    if (source === undefined || settings === null) {
      this.publish(this.blank('off'))
      return
    }
    this.publish(this.blank('joining'))
    this.enqueueQuiet(() => this.join(generation, source, settings))
  }

  sessionStart(): string | undefined {
    if (this.source() === undefined) return undefined
    this.queueSync()
    return this.current.state === 'conflict' ? conflictNote(this.current.conflictPaths) : undefined
  }

  turnEnded(): void {
    if (this.source() === undefined) return
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer)
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = undefined
      this.queueSync()
    }, MEMORY_PUSH_DEBOUNCE_MS)
  }

  accountsChanged(): void {
    if (this.joined === undefined) return
    const generation = this.generation
    this.enqueueQuiet(() => {
      if (generation === this.generation) this.publish({ ...this.current, ...this.wire() })
      return Promise.resolve()
    })
  }

  async moveLink(args: CommandArgs<'memoryMoveLink'>): Promise<{ backup: string }> {
    return this.enqueue(() => {
      if (this.joined === undefined) throw new AgentFailure('memory_not_configured')
      const entryPath = this.entryPath(args)
      const backup = moveAndLink(entryPath, this.moveTarget(args), new Date(this.deps.clock.now()))
      this.publish({ ...this.current, ...this.wire() })
      return Promise.resolve({ backup })
    })
  }

  async widen(): Promise<string[]> {
    return this.enqueue(async () => {
      const { repo, joined } = this
      if (repo === undefined || joined === undefined) throw new AgentFailure('memory_not_configured')
      const added = await repo.widen()
      if (added.length > 0) await this.syncOnce(this.generation, joined)
      return added
    })
  }

  async edit<T>(folders: readonly string[], change: (dir: string) => T): Promise<T> {
    return this.enqueue(async () => {
      const { joined } = this
      if (this.repo === undefined || joined === undefined) throw new AgentFailure('memory_not_configured')
      await this.syncOnce(this.generation, joined)
      if (this.current.state !== 'synced') throw new AgentFailure('plugin_memory_not_synced')
      const missing = folders.filter((folder) => this.current.missingShared.includes(folder))
      if (missing.length > 0) throw new AgentFailure('plugin_not_shared', { paths: missing.join(', ') })
      const changed = change(this.dir)
      await this.syncOnce(this.generation, joined)
      return changed
    })
  }

  async handover(url: string): Promise<void> {
    return this.enqueue(async () => {
      const { repo, joined } = this
      if (repo === undefined || joined === undefined) throw new AgentFailure('memory_not_configured')
      await this.syncOnce(this.generation, joined)
      if (this.current.state !== 'synced') throw new AgentFailure('memory_handover_not_synced')
      await repo.handover(url, joined.branch)
    })
  }

  async settled(): Promise<void> {
    let seen: Promise<unknown>
    do {
      seen = this.chain
      await seen
    } while (seen !== this.chain)
  }

  private moveTarget(args: CommandArgs<'memoryMoveLink'>): string {
    if (args.provider === 'agents') return join(this.dir, SKILLS_DIR, args.entry)
    return join(this.dir, args.provider === 'codex' ? GEMINI_FILE : args.entry)
  }

  private entryPath(args: CommandArgs<'memoryMoveLink'>): string {
    if (args.provider === 'agents') {
      if (args.accountId !== GEMINI_ACCOUNT_ID || args.entry.startsWith('.') || basename(args.entry) !== args.entry) {
        throw new AgentFailure('invalid_command', { entry: args.entry })
      }
      return join(agentsSkillsDir(this.deps.userHome), args.entry)
    }
    if (args.provider === 'gemini') {
      if (args.accountId !== GEMINI_ACCOUNT_ID || args.entry !== GEMINI_FILE) throw new AgentFailure('invalid_command', { entry: args.entry })
      return join(this.deps.userHome, GEMINI_DIR, GEMINI_FILE)
    }
    if (args.provider === 'codex') {
      if (args.accountId !== CODEX_ACCOUNT_ID || args.entry !== CODEX_FILE) throw new AgentFailure('invalid_command', { entry: args.entry })
      return join(this.deps.userHome, CODEX_DIR, CODEX_FILE)
    }
    const account = this.deps.claudeAccounts().find((a) => a.id === args.accountId)
    if (account === undefined || !SHARED_ENTRIES.includes(args.entry)) throw new AgentFailure('invalid_command', { entry: args.entry })
    return join(account.dir, args.entry)
  }

  private queueSync(): void {
    if (this.syncQueued) return
    this.syncQueued = true
    const generation = this.generation
    this.enqueueQuiet(async () => {
      this.syncQueued = false
      if (generation !== this.generation) return
      await this.step(generation)
    })
  }

  private async step(generation: number): Promise<void> {
    const source = this.source()
    const settings = this.settings
    if (source === undefined || settings === null) return
    if (this.joined === undefined) {
      if (this.current.state === 'unreachable' || this.current.reason === 'path_clash') await this.join(generation, source, settings)
      return
    }
    await this.syncOnce(generation, this.joined)
  }

  private repoSource(source: Active): RepoSource {
    if (source.kind === 'hub') return { url: hubRepoUrl(this.deps.hubUrl), header: `Authorization: Bearer ${this.deps.token}` }
    return { url: source.url }
  }

  private access(source: Active, reachable: boolean): { access?: boolean } {
    return source.kind === 'git' ? { access: reachable } : {}
  }

  private async join(generation: number, source: Active, settings: MemorySettings): Promise<void> {
    const repo = new MemoryRepo({ dir: this.dir, git: this.deps.git, machine: this.deps.machine, netTimeoutMs: this.deps.netTimeoutMs })
    if (source.kind === 'git') await repo.switchRemote(hubRepoUrl(this.deps.hubUrl), source.url)
    const result = await repo.join(this.repoSource(source), settings.rules, settings.jobs)
    if (generation !== this.generation) return
    this.repo = repo
    if (result.state === 'synced' || result.state === 'conflict') {
      this.joined = { remote: result.remote, branch: result.branch }
      if (result.state === 'conflict') {
        this.publish({ ...this.blank('conflict'), ...this.access(source, true), conflictPaths: result.paths })
        return
      }
      await this.syncOnce(generation, this.joined)
      return
    }
    this.publish(this.failedJoin(source, result))
  }

  private failedJoin(source: Active, result: Extract<JoinResult, { state: 'blocked' | 'unreachable' }>): MemoryStatus {
    if (result.state === 'unreachable') return { ...this.blank('unreachable'), ...this.access(source, false), unreachable: this.explain(result.cause) }
    return {
      ...this.blank('blocked'),
      reason: result.reason,
      blockedPaths: result.paths ?? [],
      ...(result.remote === undefined ? {} : { remote: result.remote }),
      ...this.access(source, true),
    }
  }

  private async syncOnce(generation: number, joined: Joined): Promise<void> {
    const source = this.source()
    const repo = this.repo
    if (source === undefined || repo === undefined) return
    if (this.current.state === 'conflict' && !(await repo.conflictCleared(joined.remote, joined.branch))) return
    const result = await repo.sync(joined.remote, joined.branch)
    if (generation !== this.generation) return
    await this.publishSync(source, repo, result)
  }

  private async publishSync(source: Active, repo: MemoryRepo, result: SyncResult): Promise<void> {
    const base = { ...this.blank(this.current.state), ...this.access(source, result.state !== 'unreachable'), secretPaths: result.secretPaths }
    if (result.state === 'busy') {
      this.busyRounds += 1
      const stalled = this.busyRounds >= MEMORY_STALL_ROUNDS
      this.publish({ ...this.current, secretPaths: result.secretPaths, ...(stalled ? { state: 'error', reason: 'sync_stalled' } : {}) })
      return
    }
    this.busyRounds = 0
    if (result.state === 'unreachable') {
      this.publish({
        ...this.current,
        ...this.access(source, false),
        state: 'unreachable',
        secretPaths: result.secretPaths,
        unreachable: this.explain(result.cause),
      })
      return
    }
    if (result.state === 'error') {
      this.publish({ ...this.current, ...this.access(source, true), state: 'error', reason: result.reason, secretPaths: result.secretPaths })
      return
    }
    if (result.state === 'blocked') {
      this.publish({ ...base, state: 'blocked', reason: result.reason, blockedPaths: result.paths })
      return
    }
    const wired = this.wire()
    const missingShared = await repo.missingShared()
    if (result.state === 'conflict') {
      this.publish({ ...base, state: 'conflict', conflictPaths: result.paths, ...wired, missingShared })
      return
    }
    this.publish({ ...base, state: 'synced', syncedAt: this.deps.clock.now(), ...wired, missingShared })
  }

  private explain(cause: UnreachableCause): MemoryUnreachable {
    return { ...cause, user: osUser() }
  }

  private wire(): Pick<MemoryStatus, 'blockers' | 'skillBlockers'> {
    const blockers: MemoryStatus['blockers'] = []
    try {
      for (const account of this.deps.claudeAccounts()) blockers.push(...wireClaudeAccount(account.id, account.dir, this.dir))
      if (this.deps.geminiConfigured()) blockers.push(...wireGemini(this.deps.userHome, this.dir))
      if (this.deps.codexConfigured()) blockers.push(...wireCodex(this.deps.userHome, this.dir))
      const skillBlockers = this.settings?.skills === false ? [] : linkSkills(this.deps.userHome, this.dir)
      return { blockers, skillBlockers }
    } catch (e) {
      this.deps.onError(e)
      return { blockers: this.current.blockers, skillBlockers: this.current.skillBlockers }
    }
  }
}
