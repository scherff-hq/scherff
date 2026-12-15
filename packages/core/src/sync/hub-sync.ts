import { commandResultSchemas, localWorkSchema, normalizeRemote, syncPrepareReplySchema } from '@scherff/protocol'
import type { CommandArgs, CommandName, LocalWork, SyncPrepareReply } from '@scherff/protocol'
import type { Links } from '../links/links'
import type { RepoActivity } from '../sessions/machine-sessions'
import type { SettingsRepo } from '../store/settings'
import type { Clock } from '../util/clock'
import { Cancelled, InvalidReply, NONE, failedNotices, pulledNotices } from './sync-notices'
import type { SyncChoice, SyncNotice, SyncOutcome } from './sync-notices'

export interface HubSyncDeps {
  activity(remote: string): RepoActivity[]
  command: Links['command']
  online(machineId: string): boolean
  busy(machineId: string, path: string): boolean
  machineName(machineId: string): Promise<string>
  settings: Pick<SettingsRepo, 'syncOn' | 'lastGiven' | 'setLastGiven'>
  clock: Clock
  timeoutMs: number | undefined
}

interface RunState {
  cancelled: boolean
  applying: boolean
}

interface Source {
  machineId: string
  cwd: string
  name: string
}

interface Run {
  target: string
  path: string
  remote: string
  source: Source
  choice: SyncChoice | undefined
  sessionId: string | undefined
}

function kept(...notices: SyncNotice[]): SyncOutcome {
  return { kind: 'kept', notices }
}

function valid<T>(result: { success: true; data: T } | { success: false }): T {
  if (!result.success) throw new InvalidReply()
  return result.data
}

export class HubSync {
  private readonly running = new Map<string, Promise<SyncOutcome>>()

  constructor(private readonly deps: HubSyncDeps) {}

  sync(target: string, path: string, remote: string, choice?: SyncChoice, sessionId?: string): Promise<SyncOutcome> {
    const key = `${target}\n${path}`
    const running = this.running.get(key)
    if (running) return running
    const next = this.start(target, path, remote, choice, sessionId).finally(() => {
      if (this.running.get(key) === next) this.running.delete(key)
    })
    this.running.set(key, next)
    return next
  }

  private async start(target: string, path: string, remote: string, choice: SyncChoice | undefined, sessionId: string | undefined): Promise<SyncOutcome> {
    const { timeoutMs } = this.deps
    if (remote === '' || timeoutMs === undefined || !(await this.deps.settings.syncOn())) return NONE
    const activity = this.deps.activity(remote)
    const found = activity.find((a) => a.machineId !== target)
    const own = activity.find((a) => a.machineId === target)?.at ?? 0
    if (found === undefined || found.at <= own) return NONE
    if (this.deps.busy(target, path)) return kept({ code: 'sync_busy' })
    const name = await this.deps.machineName(found.machineId)
    if (!this.deps.online(found.machineId)) return kept({ code: 'sync_unreachable', params: { machine: name } })
    const run: Run = { target, path, remote, source: { machineId: found.machineId, cwd: found.cwd, name }, choice, sessionId }
    return this.guarded(run, timeoutMs)
  }

  private async guarded(run: Run, timeoutMs: number): Promise<SyncOutcome> {
    const state: RunState = { cancelled: false, applying: false }
    let timer: unknown
    const timeout = new Promise<SyncOutcome>((resolve) => {
      timer = this.deps.clock.setTimeout(() => {
        if (state.applying) return
        state.cancelled = true
        resolve(kept({ code: 'sync_timeout' }))
      }, timeoutMs)
    })
    const work = this.run(run, state).catch((e: unknown): SyncOutcome => {
      if (e instanceof Cancelled) return kept({ code: 'sync_timeout' })
      return kept(...failedNotices(run.source.name, e))
    })
    try {
      return await Promise.race([work, timeout])
    } finally {
      this.deps.clock.clearTimeout(timer)
    }
  }

  private async run(run: Run, state: RunState): Promise<SyncOutcome> {
    const { target, path, source, sessionId } = run
    const own = sessionId === undefined ? {} : { sessionId }
    const call = <N extends CommandName>(machineId: string, name: N, args: CommandArgs<N>): Promise<unknown> => {
      if (state.cancelled) throw new Cancelled()
      return this.deps.command(machineId, name, args)
    }
    const [localReply, preparedReply] = await Promise.all([
      call(target, 'localWork', { path, ...own }),
      call(source.machineId, 'syncPrepare', { cwd: source.cwd }),
    ])
    const local = valid(localWorkSchema.safeParse(localReply))
    const prepared = valid(syncPrepareReplySchema.safeParse(preparedReply))
    const { work, snapshot } = prepared
    if (snapshot === undefined && work.head === local.head && work.branch === local.branch) return NONE
    const ref = snapshot?.ref ?? work.branch
    const sha = snapshot?.sha ?? work.head
    if (ref === undefined || sha === undefined) return NONE
    const decision = await this.decide(run, local)
    if (decision === 'ask') return { kind: 'choice', machine: source.name }
    if (decision === 'keep') return NONE
    if (state.cancelled) throw new Cancelled()
    state.applying = true
    return this.apply(run, { work, snapshot, ref, sha }, decision === 'backup')
  }

  private async decide(run: Run, local: LocalWork): Promise<'ask' | 'keep' | 'backup' | 'plain'> {
    if (local.dirty === 0 && !local.unpushed) return 'plain'
    const given = await this.deps.settings.lastGiven(normalizeRemote(run.remote))
    if (given?.from === run.target && given.to === run.source.machineId && given.tree === local.tree) return 'backup'
    if (run.choice === undefined) return 'ask'
    return run.choice === 'local' ? 'keep' : 'backup'
  }

  private async apply(run: Run, prepared: SyncPrepareReply & { ref: string; sha: string }, backupFirst: boolean): Promise<SyncOutcome> {
    const { target, path, remote, source, sessionId } = run
    const { work, snapshot, ref, sha } = prepared
    const branch = work.branch === undefined ? {} : { branch: work.branch }
    const args: CommandArgs<'syncApply'> = {
      path,
      ...(sessionId === undefined ? {} : { sessionId }),
      target: { sha, wip: snapshot !== undefined, ...branch, remoteUrl: remote, refs: [ref] },
      ...(backupFirst ? { backupFirst: true } : {}),
    }
    const applied = valid(commandResultSchemas.syncApply.safeParse(await this.deps.command(target, 'syncApply', args)))
    if (work.tree !== undefined) await this.deps.settings.setLastGiven(normalizeRemote(remote), { from: source.machineId, to: target, tree: work.tree })
    const changes = snapshot === undefined ? 0 : work.dirty
    return { kind: 'pulled', notices: pulledNotices(source.name, applied.git, changes, ref, work.untracked, applied.backup) }
  }
}
