import type { JobSnapshot } from '@scherff/protocol'
import type { IntentResult, NoticeParams } from '@scherff/sdk'
import { OK, refuse } from '../input/common'
import type { ActionHandlers } from '../input/common'
import type { JobsConfig } from '../config/hub-config'
import type { ControlChat } from '../control/chat'
import type { Dashboard } from '../control/dashboard'
import type { Links } from '../links/links'
import { hubKey } from '../sessions/directory'
import type { SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import { jobEntries } from './entries'
import { JOBS_KV, jobRecordSchema, recordKey } from './record'
import type { JobRecord, Notified } from './record'

export interface JobsOptions {
  store: Store
  directory: SessionDirectory
  links: Links
  chat: ControlChat
  dashboard: Pick<Dashboard, 'schedule' | 'setJobs'>
  clock: Clock
  config: JobsConfig
  machines: () => Promise<Machine[]>
  log: (scope: string) => (e: unknown) => void
}

export interface Jobs {
  actions: ActionHandlers
  attach(): () => void
  settled(): Promise<void>
  stop(): void
}

type Counter = 'fail' | 'diff'
type NoticeKind = 'job_failed_more' | 'job_diff_more' | 'job_finished' | 'job_failed' | 'job_died' | 'job_silent'

const COUNTERS: { kind: Counter; code: NoticeKind }[] = [
  { kind: 'fail', code: 'job_failed_more' },
  { kind: 'diff', code: 'job_diff_more' },
]

const SECOND_MS = 1000
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

const ENDED_NOTICE = { finished: 'job_finished', failed: 'job_failed', died: 'job_died' } as const

const FRESH: Notified = { fail: 0, diff: 0, silent: false, ended: false }

function progressOf(job: JobSnapshot): string {
  return job.total === undefined ? String(job.done) : `${String(job.done)}/${String(job.total)}`
}

class JobsService implements Jobs {
  private readonly kv
  private readonly failure: (e: unknown) => void
  private readonly timers = new Map<string, unknown>()
  private chain: Promise<void> = Promise.resolve()
  private detach: (() => void) | undefined

  constructor(private readonly options: JobsOptions) {
    this.kv = options.store.kv(JOBS_KV)
    this.failure = options.log('jobs')
    options.dashboard.setJobs({ entries: () => this.entries() })
    options.store.onSweep(() => this.sweep())
  }

  get actions(): ActionHandlers {
    return {
      'job.archive': (a) => this.mark(recordKey(a.machineId, a.jobId), (record) => ({ ...record, archivedAt: this.options.clock.now() })),
      'job.restore': (a) =>
        this.mark(recordKey(a.machineId, a.jobId), (record) => {
          const next = { ...record }
          delete next.archivedAt
          return next
        }),
      'job.remove': (a) =>
        this.mark(
          recordKey(a.machineId, a.jobId),
          (record) => ({ ...record, deletedAt: this.options.clock.now() }),
          (record) => (record.job.state === 'running' ? refuse('job_running') : undefined),
        ),
      'job.archiveFinished': () => this.archiveFinished(),
    }
  }

  attach(): () => void {
    this.detach?.()
    const off = this.options.links.onMessage('jobUpdate', (machineId, msg) => {
      this.enqueue(() => this.apply(machineId, msg.job))
    })
    this.detach = off
    return () => {
      this.stop()
    }
  }

  stop(): void {
    this.detach?.()
    this.detach = undefined
    for (const handle of this.timers.values()) this.options.clock.clearTimeout(handle)
    this.timers.clear()
  }

  async settled(): Promise<void> {
    await this.chain
  }

  private enqueue(work: () => Promise<void>): void {
    this.chain = this.chain.then(work).catch(this.failure)
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work)
    this.chain = run.then(() => undefined, this.failure)
    return run
  }

  private mark(key: string, change: (record: JobRecord) => JobRecord, guard?: (record: JobRecord) => IntentResult | undefined): Promise<IntentResult> {
    return this.exclusive(async () => {
      const record = await this.load(key)
      if (record === undefined || record.deletedAt !== undefined) return refuse('job_unknown')
      const refused = guard?.(record)
      if (refused !== undefined) return refused
      await this.kv.put(key, change(record))
      this.options.dashboard.schedule()
      return OK
    })
  }

  private archiveFinished(): Promise<IntentResult> {
    return this.exclusive(async () => {
      const now = this.options.clock.now()
      let archived = 0
      for (const row of await this.kv.list('')) {
        const parsed = jobRecordSchema.safeParse(row.value)
        if (!parsed.success) continue
        const record = parsed.data
        if (record.job.state === 'running' || record.archivedAt !== undefined || record.deletedAt !== undefined) continue
        await this.kv.put(row.key, { ...record, archivedAt: now })
        archived++
      }
      if (archived > 0) this.options.dashboard.schedule()
      return OK
    })
  }

  private async load(key: string): Promise<JobRecord | undefined> {
    const parsed = jobRecordSchema.safeParse(await this.kv.get(key))
    return parsed.success ? parsed.data : undefined
  }

  private async records(): Promise<JobRecord[]> {
    const rows = await this.kv.list('')
    return rows.flatMap((row) => {
      const parsed = jobRecordSchema.safeParse(row.value)
      return parsed.success ? [parsed.data] : []
    })
  }

  private async entries() {
    const { machines, links } = { machines: await this.options.machines(), links: this.options.links }
    return jobEntries(await this.records(), machines, (machineId) => links.isOnline(machineId))
  }

  private async apply(machineId: string, job: JobSnapshot): Promise<void> {
    const key = recordKey(machineId, job.id)
    const previous = await this.load(key)
    if (previous !== undefined && job.updatedAt < previous.job.updatedAt) return
    const conversationId = previous?.conversationId ?? this.options.directory.get(hubKey(machineId, job.tag))?.conversationId
    const record: JobRecord = {
      machineId,
      ...(previous?.archivedAt === undefined ? {} : { archivedAt: previous.archivedAt }),
      ...(previous?.deletedAt === undefined ? {} : { deletedAt: previous.deletedAt }),
      ...(conversationId === undefined ? {} : { conversationId }),
      job,
      notified: previous === undefined ? { ...FRESH } : { ...previous.notified },
    }
    await this.decide(key, record)
    await this.kv.put(key, record)
    this.options.dashboard.schedule()
  }

  private async decide(key: string, record: JobRecord): Promise<void> {
    const { job, notified } = record
    if (job.state !== 'running') {
      this.clearTimers(key)
      if (notified.ended) return
      notified.ended = true
      notified.fail = job.fail
      notified.diff = job.diff
      if (job.state !== 'stopped') await this.notify(record, ENDED_NOTICE[job.state])
      return
    }
    if (job.silent && !notified.silent) {
      notified.silent = true
      await this.notify(record, 'job_silent')
    } else if (!job.silent) {
      notified.silent = false
    }
    for (const counter of COUNTERS) await this.count(key, record, counter)
  }

  private async count(key: string, record: JobRecord, counter: { kind: Counter; code: NoticeKind }): Promise<void> {
    const { job, notified } = record
    const { kind, code } = counter
    if (job[kind] <= notified[kind]) return
    const { clock, config } = this.options
    const last = kind === 'fail' ? notified.failAt : notified.diffAt
    const wait = last === undefined ? 0 : last + config.burstSeconds * SECOND_MS - clock.now()
    if (wait > 0) {
      this.later(key, kind, wait)
      return
    }
    notified[kind] = job[kind]
    if (kind === 'fail') notified.failAt = clock.now()
    else notified.diffAt = clock.now()
    await this.notify(record, code)
  }

  private later(key: string, kind: Counter, wait: number): void {
    const slot = `${key}#${kind}`
    if (this.timers.has(slot)) return
    const { clock } = this.options
    this.timers.set(
      slot,
      clock.setTimeout(() => {
        this.timers.delete(slot)
        this.enqueue(() => this.flush(key))
      }, wait),
    )
  }

  private async flush(key: string): Promise<void> {
    const record = await this.load(key)
    if (record?.job.state !== 'running') return
    for (const counter of COUNTERS) await this.count(key, record, counter)
    await this.kv.put(key, record)
  }

  private clearTimers(key: string): void {
    for (const kind of ['fail', 'diff']) {
      const slot = `${key}#${kind}`
      const handle = this.timers.get(slot)
      if (handle === undefined) continue
      this.options.clock.clearTimeout(handle)
      this.timers.delete(slot)
    }
  }

  private async notify(record: JobRecord, code: NoticeKind): Promise<void> {
    const { job } = record
    const machine = (await this.options.machines()).find((m) => m.id === record.machineId)
    const base = { name: job.name, machine: machine?.name ?? record.machineId, progress: progressOf(job) }
    const extra: Record<NoticeKind, NoticeParams> = {
      job_failed_more: { fail: job.fail },
      job_diff_more: { diff: job.diff },
      job_finished: { fail: job.fail, diff: job.diff },
      job_failed: { fail: job.fail, diff: job.diff },
      job_died: { fail: job.fail, diff: job.diff },
      job_silent: { minutes: Math.floor((this.options.clock.now() - job.activityAt) / MINUTE_MS) },
    }
    await this.options.chat.notice(code, { ...base, ...extra[code] }, { notify: true })
  }

  private async sweep(): Promise<void> {
    const before = this.options.clock.now() - this.options.config.keepDays * DAY_MS
    for (const row of await this.kv.list('')) {
      const parsed = jobRecordSchema.safeParse(row.value)
      const last = parsed.success ? (parsed.data.job.endedAt ?? parsed.data.job.updatedAt) : undefined
      if (last === undefined || last < before) await this.kv.delete(row.key)
    }
    this.options.dashboard.schedule()
  }
}

export function createJobs(options: JobsOptions): Jobs {
  return new JobsService(options)
}
