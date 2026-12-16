import type { AlarmLimits } from '@scherff/sdk'
import type { AlarmRepo, Alarm, AlarmClaim, AlarmRun } from '../store/alarms'
import type { Clock } from '../util/clock'
import { newUlid } from '../util/ulid'
import type { LimitsSource } from './limits'
import { catchUp } from './schedule'

const MAX_TIMER_MS = 2 ** 31 - 1

export interface SchedulerDeps {
  repo: AlarmRepo
  clock: Clock
  sweepMs: number
  limits: LimitsSource
  claimed(run: AlarmRun): Promise<void>
  missed(run: AlarmRun, alarm: Alarm): Promise<void>
  rejected(alarm: Alarm, error: unknown): Promise<void>
  swept(): Promise<void>
  failure(e: unknown): void
}

export class AlarmScheduler {
  private timer: unknown
  private sweep: unknown
  private running = false
  private armed = 0
  private readonly inflight = new Set<Promise<void>>()

  constructor(private readonly deps: SchedulerDeps) {}

  start(): void {
    this.running = true
    this.rearm()
    this.armSweep()
  }

  stop(): void {
    this.running = false
    this.clear()
    if (this.sweep !== undefined) this.deps.clock.clearTimeout(this.sweep)
    this.sweep = undefined
  }

  rearm(): void {
    this.clear()
    this.track(this.arm())
  }

  async tick(): Promise<void> {
    const work = this.scan()
    this.track(work)
    await work
    await this.settled()
  }

  async settled(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight])
  }

  private clear(): void {
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer)
    this.timer = undefined
  }

  private track(work: Promise<void>): void {
    const guarded = work.catch((e: unknown) => {
      this.deps.failure(e)
    })
    this.inflight.add(guarded)
    void guarded.then(() => this.inflight.delete(guarded))
  }

  private async arm(): Promise<void> {
    const ticket = ++this.armed
    const earliest = await this.deps.repo.earliest()
    if (ticket !== this.armed || earliest === undefined || !this.running) return
    this.clear()
    const wait = Math.min(Math.max(earliest - this.deps.clock.now(), 0), MAX_TIMER_MS)
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = undefined
      this.track(this.scan())
    }, wait)
  }

  private armSweep(): void {
    this.sweep = this.deps.clock.setTimeout(() => {
      this.track(this.sweepOnce())
      if (this.running) this.armSweep()
    }, this.deps.sweepMs)
  }

  private async sweepOnce(): Promise<void> {
    await this.scan()
    await this.deps.swept()
  }

  private async scan(): Promise<void> {
    const now = this.deps.clock.now()
    const limits = await this.deps.limits()
    for (const alarm of await this.deps.repo.due(now)) await this.guarded(alarm, now, limits)
    if (this.running) await this.arm()
  }

  private async guarded(alarm: Alarm, now: number, limits: AlarmLimits): Promise<void> {
    try {
      await this.claim(alarm, now, limits)
    } catch (e) {
      this.track(this.deps.rejected(alarm, e))
    }
  }

  private async claim(alarm: Alarm, now: number, limits: AlarmLimits): Promise<void> {
    const due = alarm.nextRunAt
    if (due === undefined) throw new Error(`active alarm ${alarm.id} has no next run`)
    const plan = alarm.schedule.kind === 'once' ? { scheduledFor: alarm.schedule.runAt, skipped: 0, next: undefined } : catchUp(alarm.schedule, due, now)
    const late = now - plan.scheduledFor > limits.lateAfterSeconds * 1000
    const state = alarm.schedule.kind === 'once' && late ? 'missed' : 'pending'
    const claim: AlarmClaim = {
      alarmId: alarm.id,
      due,
      next: plan.next,
      status: plan.next === undefined ? 'done' : 'active',
      now,
      run: { id: newUlid(now), scheduledFor: plan.scheduledFor, late, skipped: plan.skipped, state },
    }
    const run = await this.deps.repo.claim(claim)
    if (run === undefined) return
    this.track(state === 'missed' ? this.deps.missed(run, alarm) : this.deps.claimed(run))
  }
}
