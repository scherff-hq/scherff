import { jobEndState, jobSnapshotSchema } from '@scherff/protocol'
import type { JobOp, JobOutcome, JobSnapshot, JobState, JobUpdate } from '@scherff/protocol'
import type { Clock } from '../util/clock'
import { compilePatterns, type Matcher, type Scanned } from './matcher'
import type { LineScanner } from './scanner'
import type { JobStore, StoredJob } from './job-store'
import { readNewLines, type FileStat, type LinesRead, type ReadBytes } from './tail'

export interface JobSettings {
  silenceMinutes: number
  reportSeconds: number
  readChunkBytes: number
  readBudgetBytes: number
  keepHours: number
  maxLineChars: number
  scanBudgetMs: number
  scanGraceMs: number
  maxRunning: number
}

export interface JobWatcherDeps {
  clock: Clock
  settings: JobSettings
  store: JobStore
  read: ReadBytes
  scanner: LineScanner
  stat(path: string): FileStat | undefined
  alive(pid: number, start: string | undefined): boolean
  startOf(pid: number): string | undefined
  failure(e: unknown): void
  send(msg: JobUpdate): boolean
  newId(): string
}

type WatchOp = Extract<JobOp, { kind: 'watch' }>

interface ScanOutcome {
  counted: Scanned
  offset: number
}

interface Entry {
  job: StoredJob
  matcher: Matcher
  dirty: boolean
  urgent: boolean
  lastSentAt: number | undefined
  size: number | undefined
  draining: boolean
  probing: boolean
  stalledAt: number | undefined
  busy: boolean
}

const MINUTE_MS = 60_000
const SECOND_MS = 1000
const HOUR_MS = 3_600_000

const failure = (code: 'job_bad_pattern' | 'job_bad_path' | 'job_unknown' | 'job_limit', detail?: string): JobOutcome => ({
  ok: false,
  error: detail === undefined ? { code } : { code, detail },
})

function snapshotOf(job: StoredJob): JobSnapshot {
  return jobSnapshotSchema.parse(job)
}

function terminal(state: JobState): boolean {
  return state !== 'running'
}

function moreToRead(read: LinesRead, before: number, offset: number, stat: FileStat | undefined): boolean {
  return (offset > before || read.lines.length > 0) && offset < (stat?.size ?? 0)
}

export class JobWatcher {
  private readonly entries = new Map<string, Entry>()
  private persistNeeded = false
  private turn = 0
  private ticking = false
  private closed = false

  constructor(private readonly deps: JobWatcherDeps) {
    for (const job of deps.store.load()) {
      const matcher = compilePatterns(job.patterns)
      if ('invalid' in matcher) continue
      this.entries.set(job.id, {
        job,
        matcher,
        dirty: true,
        urgent: true,
        lastSentAt: undefined,
        size: undefined,
        draining: false,
        probing: false,
        stalledAt: undefined,
        busy: false,
      })
    }
  }

  async watch(tag: string, op: WatchOp): Promise<JobOutcome> {
    const refused = this.refusal(op)
    if (refused !== undefined) return refused
    const matcher = compilePatterns(op.patterns)
    if ('invalid' in matcher) return failure('job_bad_pattern', matcher.invalid)
    const now = this.deps.clock.now()
    const pidStart = op.pid === undefined ? undefined : this.deps.startOf(op.pid)
    const job: StoredJob = {
      id: this.deps.newId(),
      tag,
      name: op.name,
      state: 'running',
      done: 0,
      fail: 0,
      diff: 0,
      logPath: op.logPath,
      silent: false,
      startedAt: now,
      activityAt: now,
      updatedAt: now,
      offset: 0,
      silenceMinutes: op.silenceMinutes ?? this.deps.settings.silenceMinutes,
      ...(op.total === undefined ? {} : { total: op.total }),
      ...(op.pid === undefined ? {} : { pid: op.pid }),
      ...(pidStart === undefined ? {} : { pidStart }),
      ...(op.resultPath === undefined ? {} : { resultPath: op.resultPath }),
      ...(op.patterns === undefined ? {} : { patterns: op.patterns }),
    }
    const entry: Entry = {
      job,
      matcher,
      dirty: true,
      urgent: true,
      lastSentAt: undefined,
      size: undefined,
      draining: false,
      probing: false,
      stalledAt: undefined,
      busy: false,
    }
    this.entries.set(job.id, entry)
    this.persistNeeded = true
    try {
      await this.advance(entry, now, now + this.deps.settings.scanBudgetMs)
    } catch (e) {
      this.entries.delete(job.id)
      throw e
    }
    this.flush(entry, now)
    this.persist()
    return { ok: true, data: { kind: 'watching', job: snapshotOf(entry.job) } }
  }

  stop(id: string): JobOutcome {
    const entry = this.entries.get(id)
    if (entry === undefined) return failure('job_unknown')
    if (entry.job.state === 'running') {
      const now = this.deps.clock.now()
      this.end(entry, 'stopped', now)
      this.flush(entry, now)
      this.persist()
    }
    return { ok: true, data: { kind: 'stopped', job: snapshotOf(entry.job) } }
  }

  list(): JobSnapshot[] {
    return [...this.entries.values()].map((entry) => snapshotOf(entry.job))
  }

  async tick(): Promise<void> {
    if (this.ticking || this.isClosed()) return
    this.ticking = true
    try {
      const now = this.deps.clock.now()
      const deadline = now + this.deps.settings.scanBudgetMs
      const entries = [...this.entries.values()]
      const first = entries.length === 0 ? 0 : this.turn % entries.length
      this.turn += 1
      for (const [index, entry] of [...entries.slice(first), ...entries.slice(0, first)].entries()) {
        if (this.isClosed() || (index > 0 && this.deps.clock.now() >= deadline)) break
        if (entry.busy) continue
        try {
          await this.advance(entry, now, deadline)
          this.flush(entry, now)
        } catch (e) {
          if (!this.isClosed()) this.deps.failure(e)
        }
      }
      this.prune(now)
      this.persist()
    } finally {
      this.ticking = false
    }
  }

  private isClosed(): boolean {
    return this.closed
  }

  close(): void {
    this.closed = true
    this.deps.scanner.close()
  }

  private refusal(op: WatchOp): JobOutcome | undefined {
    if (!op.logPath.startsWith('/') || (op.resultPath !== undefined && !op.resultPath.startsWith('/'))) return failure('job_bad_path')
    if (this.deps.stat(op.logPath)?.isFile === false) return failure('job_bad_path', 'the log path is not a regular file')
    if (this.running() >= this.deps.settings.maxRunning) return failure('job_limit', String(this.deps.settings.maxRunning))
    return undefined
  }

  private running(): number {
    let count = 0
    for (const entry of this.entries.values()) if (!terminal(entry.job.state)) count += 1
    return count
  }

  private persist(): void {
    if (!this.persistNeeded) return
    this.persistNeeded = false
    this.deps.store.save([...this.entries.values()].map((entry) => entry.job))
  }

  private fingerprint(job: StoredJob): string {
    return JSON.stringify({ ...job, updatedAt: 0 })
  }

  private async advance(entry: Entry, now: number, deadline: number): Promise<void> {
    const { job } = entry
    if (terminal(job.state)) return
    const before = this.fingerprint(job)
    const was = { fail: job.fail, diff: job.diff, silent: job.silent }
    const alive = job.pid === undefined ? true : this.deps.alive(job.pid, job.pidStart)
    if (this.resultReady(job)) job.resultReady = true
    entry.busy = true
    try {
      await this.readLog(entry, now, deadline, !alive || job.resultReady === true)
    } finally {
      entry.busy = false
    }
    if (terminal(job.state)) return
    this.settle(entry, alive, now)
    if (this.fingerprint(job) === before) return
    job.updatedAt = now
    entry.dirty = true
    this.persistNeeded = true
    if (job.fail > was.fail || job.diff > was.diff || job.silent !== was.silent || terminal(job.state)) entry.urgent = true
  }

  private settle(entry: Entry, alive: boolean, now: number): void {
    const { job } = entry
    const processed = job.total !== undefined && job.done + job.fail >= job.total
    const reported = job.resultReady === true && !entry.draining
    if (!alive && !entry.draining) {
      if (processed || job.total === undefined || job.resultReady === true) this.complete(entry, now)
      else this.end(entry, 'died', now)
    } else if (processed || reported) this.complete(entry, now)
    else job.silent = now - job.activityAt > job.silenceMinutes * MINUTE_MS
  }

  private async readLog(entry: Entry, now: number, deadline: number, closed: boolean): Promise<void> {
    const { job } = entry
    const stat = this.deps.stat(job.logPath)
    if (stat !== undefined && stat.size < job.offset) job.offset = 0
    const { settings } = this.deps
    const limits = { chunkBytes: settings.readChunkBytes, budgetBytes: settings.readBudgetBytes, outOfTime: () => this.deps.clock.now() >= deadline }
    let read = readNewLines(this.deps.read, job.logPath, job.offset, limits)
    if (closed && read.lines.length === 0) read = readNewLines(this.deps.read, job.logPath, job.offset, { ...limits, final: true })
    const before = job.offset
    const { counted, offset } = await this.scan(entry, read, before, deadline)
    if (terminal(job.state)) return
    job.offset = offset
    const advanced = job.offset > before
    entry.draining = moreToRead(read, before, job.offset, stat)
    if (advanced) job.activityAt = now
    job.done += counted.done
    job.fail += counted.fail
    job.diff += counted.diff
    if (counted.current !== undefined) job.current = counted.current
    const size = stat?.size
    if (size !== undefined && entry.size !== undefined && size !== entry.size) job.activityAt = now
    entry.size = size
  }

  private async scan(entry: Entry, read: LinesRead, before: number, deadline: number): Promise<ScanOutcome> {
    const { job } = entry
    const { settings } = this.deps
    const total: Scanned = { done: 0, fail: 0, diff: 0, processed: 0 }
    const groups = entry.probing ? read.lines.map((line) => [line]) : [read.lines]
    for (const lines of groups) {
      const remaining = deadline - this.deps.clock.now()
      if (total.processed > 0 && remaining <= 0) break
      const retry = lines.length === 1 && entry.stalledAt === this.offsetAfter(read, before, total.processed)
      const result = await this.deps.scanner.scan(
        { patterns: job.patterns, lines, maxLineChars: settings.maxLineChars, budgetMs: retry ? settings.scanBudgetMs : Math.max(remaining, 0) },
        settings.scanGraceMs,
      )
      if (result === undefined) return this.timedOut(entry, read, before, total, lines.length)
      total.done += result.done
      total.fail += result.fail
      total.diff += result.diff
      total.processed += result.processed
      if (result.current !== undefined) total.current = result.current
      if (result.processed < lines.length) break
    }
    entry.stalledAt = undefined
    entry.probing = entry.probing && total.processed < read.lines.length
    return { counted: total, offset: this.offsetAfter(read, before, total.processed) }
  }

  private timedOut(entry: Entry, read: LinesRead, before: number, total: Scanned, groupSize: number): ScanOutcome {
    if (groupSize > 1) {
      entry.probing = true
      return { counted: total, offset: this.offsetAfter(read, before, total.processed) }
    }
    const at = this.offsetAfter(read, before, total.processed)
    if (entry.stalledAt !== at) {
      entry.stalledAt = at
      return { counted: total, offset: at }
    }
    entry.stalledAt = undefined
    entry.job.skippedLines = (entry.job.skippedLines ?? 0) + 1
    this.deps.failure(new Error(`job ${entry.job.name}: skipped a log line that took longer than the scan budget to match`))
    return { counted: total, offset: this.offsetAfter(read, before, total.processed + 1) }
  }

  private offsetAfter(read: LinesRead, before: number, processed: number): number {
    if (processed === read.lines.length) return read.offset
    return read.ends[processed - 1] ?? before
  }

  private resultReady(job: StoredJob): boolean {
    if (job.resultReady === true) return true
    if (job.resultPath === undefined) return false
    const stat = this.deps.stat(job.resultPath)
    return stat !== undefined && stat.mtimeMs >= Math.floor(job.startedAt / SECOND_MS) * SECOND_MS
  }

  private complete(entry: Entry, now: number): void {
    const { state, reason } = jobEndState(entry.job)
    if (reason !== undefined) entry.job.reason = reason
    this.end(entry, state, now)
  }

  private end(entry: Entry, state: JobState, now: number): void {
    const { job } = entry
    const before = this.fingerprint(job)
    job.state = state
    job.silent = false
    job.endedAt = now
    if (this.fingerprint(job) !== before) {
      job.updatedAt = now
      entry.dirty = true
      entry.urgent = true
      this.persistNeeded = true
    }
  }

  private flush(entry: Entry, now: number): void {
    if (!entry.dirty) return
    const interval = this.deps.settings.reportSeconds * SECOND_MS
    if (!entry.urgent && entry.lastSentAt !== undefined && now - entry.lastSentAt < interval) return
    if (!this.deps.send({ type: 'jobUpdate', job: snapshotOf(entry.job) })) return
    entry.dirty = false
    entry.urgent = false
    entry.lastSentAt = now
  }

  private prune(now: number): void {
    const keep = this.deps.settings.keepHours * HOUR_MS
    for (const [id, entry] of this.entries) {
      const { job } = entry
      if (!terminal(job.state) || entry.dirty || job.endedAt === undefined || now - job.endedAt < keep) continue
      this.entries.delete(id)
      this.persistNeeded = true
    }
  }
}
