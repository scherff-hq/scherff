import type { JobUpdate } from '@scherff/protocol'
import { compilePatterns, JobWatcher, scanLines } from '../../src/index'
import type { FileStat, JobSettings, JobStore, LineScanner, StoredJob } from '../../src/index'
import { TimerClock } from './timer-clock'

export const SETTINGS: JobSettings = {
  silenceMinutes: 30,
  reportSeconds: 20,
  readChunkBytes: 64,
  readBudgetBytes: 4096,
  keepHours: 24,
  maxLineChars: 4096,
  scanBudgetMs: 1000,
  scanGraceMs: 500,
  maxRunning: 50,
}

export const MINUTE = 60_000
export const SECOND = 1000

export class FakeFiles {
  private readonly files = new Map<string, { data: Buffer; mtimeMs: number }>()
  readonly special = new Set<string>()

  constructor(private readonly clock: TimerClock) {}

  write(path: string, text: string): void {
    this.files.set(path, { data: Buffer.from(text), mtimeMs: this.clock.t })
  }

  append(path: string, text: string): void {
    const current = this.files.get(path)
    this.files.set(path, { data: Buffer.concat([current?.data ?? Buffer.alloc(0), Buffer.from(text)]), mtimeMs: this.clock.t })
  }

  remove(path: string): void {
    this.files.delete(path)
  }

  read = (path: string, offset: number, length: number): Uint8Array => this.files.get(path)?.data.subarray(offset, offset + length) ?? new Uint8Array(0)

  stat = (path: string): FileStat | undefined => {
    const file = this.files.get(path)
    if (this.special.has(path)) return { size: 0, mtimeMs: this.clock.t, isFile: false }
    return file === undefined ? undefined : { size: file.data.length, mtimeMs: file.mtimeMs, isFile: true }
  }
}

export class MemoryJobStore implements JobStore {
  jobs: StoredJob[] = []
  saves = 0
  load(): StoredJob[] {
    return structuredClone(this.jobs)
  }
  save(jobs: StoredJob[]): void {
    this.saves += 1
    this.jobs = structuredClone(jobs)
  }
}

export function syncScanner(clock: TimerClock): LineScanner {
  return {
    scan: (request) => {
      const matcher = compilePatterns(request.patterns)
      if ('invalid' in matcher) return Promise.reject(new Error('invalid pattern'))
      const deadline = clock.now() + request.budgetMs
      return Promise.resolve(scanLines(matcher, request.lines, { maxLineChars: request.maxLineChars, outOfTime: () => clock.now() >= deadline }))
    },
    close: () => undefined,
  }
}

export interface JobRig {
  clock: TimerClock
  files: FakeFiles
  store: MemoryJobStore
  sent: JobUpdate[]
  alive: Set<number>
  starts: Map<number, string>
  failures: unknown[]
  link: { open: boolean }
  scan: LineScanner['scan']
  closes: { count: number }
  settings: JobSettings
  watcher: JobWatcher
  rebuild(): JobWatcher
}

export function jobRig(overrides: Partial<JobSettings> = {}, existing?: { clock: TimerClock; files: FakeFiles; store: MemoryJobStore }): JobRig {
  const clock = existing?.clock ?? new TimerClock()
  const files = existing?.files ?? new FakeFiles(clock)
  const store = existing?.store ?? new MemoryJobStore()
  const sent: JobUpdate[] = []
  const alive = new Set<number>()
  const starts = new Map<number, string>()
  const failures: unknown[] = []
  const link = { open: true }
  const closes = { count: 0 }
  const settings = { ...SETTINGS, ...overrides }
  let counter = 0
  const build = (): JobWatcher =>
    new JobWatcher({
      clock,
      settings,
      store,
      scanner: {
        scan: (request, grace) => rig.scan(request, grace),
        close: () => {
          closes.count += 1
        },
      },
      read: (path, offset, length) => files.read(path, offset, length),
      stat: (path) => files.stat(path),
      alive: (pid, start) => alive.has(pid) && (start === undefined || starts.get(pid) === start),
      startOf: (pid) => starts.get(pid),
      failure: (e) => {
        failures.push(e)
      },
      send: (msg) => {
        if (!link.open) return false
        sent.push(structuredClone(msg))
        return true
      },
      newId: () => `job-${String((counter += 1))}`,
    })
  const rig: JobRig = {
    clock,
    files,
    store,
    sent,
    alive,
    starts,
    failures,
    link,
    scan: syncScanner(clock).scan,
    closes,
    settings,
    watcher: build(),
    rebuild: () => (rig.watcher = build()),
  }
  return rig
}
