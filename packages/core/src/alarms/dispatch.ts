import type { AlarmRunState } from '@scherff/protocol'
import type { ActionButton, IntentResult, Locale, Ulid } from '@scherff/sdk'
import { t } from '@scherff/sdk'
import type { Records } from '../bus/records'
import type { ControlChat } from '../control/chat'
import { noticeBlock } from '../control/chat'
import { createSerial } from '../flow/serial'
import { inputVerdict, liveSession, refuse } from '../input/common'
import type { Refusal } from '../input/common'
import type { UserInput } from '../input/user-input'
import type { SessionStart } from '../plugins/launch'
import type { SessionDirectory } from '../sessions/directory'
import { latestLive, newestInChain } from '../sessions/titles'
import type { Alarm, AlarmRun } from '../store/alarms'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import type { LimitsSource } from './limits'
import { displayZone, timeText } from './schedule'

const MINUTE_MS = 60_000
const OPEN: AlarmRunState[] = ['pending', 'waiting']
const DELIVERING: AlarmRunState[] = ['delivering']

export interface DispatcherDeps {
  store: Store
  records: Records
  clock: Clock
  limits: LimitsSource
  locale: Locale
  hubTimezone: string | undefined
  directory: SessionDirectory
  isOnline(machineId: string): boolean
  machines: () => Promise<Machine[]>
  chat: ControlChat
  user: Pick<UserInput, 'userMessage'>
  start: SessionStart
  changed(): void
  failure: (e: unknown) => void
}

function alarmHeader(locale: Locale, alarm: Alarm, run: AlarmRun, zone: string | undefined): string {
  const params = {
    title: alarm.title,
    time: timeText(run.scheduledFor, zone),
    minutes: Math.round((run.firedAt - run.scheduledFor) / MINUTE_MS),
    skipped: run.skipped,
  }
  const skipped = run.skipped > 0
  if (run.late) return t(locale, skipped ? 'alarm_header_late_skipped' : 'alarm_header_late', params)
  return t(locale, skipped ? 'alarm_header_skipped' : 'alarm_header', params)
}

type Delivered = { ok: true; conversationId: Ulid } | Refusal

export class AlarmDispatcher {
  private readonly blocked = new Map<Ulid, number>()
  private readonly delivering = new Map<Ulid, number>()
  private readonly windows = new Map<string, number>()
  private readonly inflight = new Set<Promise<void>>()
  private readonly serial

  constructor(private readonly deps: DispatcherDeps) {
    this.serial = createSerial(deps.failure)
  }

  dispatch(run: AlarmRun): Promise<void> {
    return this.track(this.deliverOne(run))
  }

  missed(run: AlarmRun, alarm: Alarm): Promise<void> {
    return this.track(this.reportMissed(run, alarm))
  }

  rejected(alarm: Alarm, error: unknown): Promise<void> {
    return this.track(this.pause(alarm, error))
  }

  recheck(): Promise<void> {
    return this.track(this.flush(() => true))
  }

  machineBack(machineId: string): Promise<void> {
    return this.track(this.back(machineId))
  }

  recover(): Promise<void> {
    return this.track(this.restore())
  }

  async settled(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight])
    await this.serial.settled()
  }

  private track(work: Promise<void>): Promise<void> {
    const quiet = work.then(
      () => undefined,
      () => undefined,
    )
    const entry = quiet.then(() => {
      this.inflight.delete(entry)
    })
    this.inflight.add(entry)
    return work
  }

  private async back(machineId: string): Promise<void> {
    await this.deps.directory.settled()
    const limits = await this.deps.limits()
    this.windows.set(machineId, this.deps.clock.now() + limits.reconnectTimeoutSeconds * 1000)
    await this.flush((run) => run.machineId === machineId)
  }

  private async restore(): Promise<void> {
    const { store, chat } = this.deps
    for (const run of await store.alarms.openRuns(['delivering'])) {
      if (this.delivering.has(run.id)) continue
      if (!(await store.alarms.moveRun(run.id, ['delivering'], { state: 'interrupted' }))) continue
      const alarm = await store.alarms.get(run.alarmId)
      if (alarm !== undefined) await chat.notice('alarm_interrupted', { title: alarm.title }, { notify: true })
    }
    this.deps.changed()
    await this.flush(() => true)
  }

  private async flush(wanted: (run: AlarmRun) => boolean): Promise<void> {
    const runs = (await this.deps.store.alarms.openRuns(['pending', 'waiting'])).filter(wanted).sort((a, b) => a.scheduledFor - b.scheduledFor)
    for (const run of runs) {
      try {
        await this.deliverOne(run)
      } catch (e) {
        this.deps.failure(e)
      }
    }
  }

  private async begin(run: AlarmRun, machine: Machine): Promise<boolean> {
    return this.deps.store.alarms.moveRun(run.id, OPEN, { state: 'delivering', machineId: machine.id })
  }

  private async deliverOne(run: AlarmRun): Promise<void> {
    this.delivering.set(run.id, (this.delivering.get(run.id) ?? 0) + 1)
    try {
      await this.deliver(run)
    } finally {
      const left = (this.delivering.get(run.id) ?? 1) - 1
      if (left > 0) this.delivering.set(run.id, left)
      else this.delivering.delete(run.id)
    }
  }

  private async deliver(run: AlarmRun): Promise<void> {
    const { store } = this.deps
    const alarm = await store.alarms.get(run.alarmId)
    if (alarm === undefined) return
    if (alarm.status === 'paused' || alarm.status === 'cancelled' || alarm.deletedAt !== undefined) {
      await store.alarms.moveRun(run.id, ['pending', 'waiting'], { state: 'superseded' })
      return
    }
    const machineId = await this.machineOf(alarm)
    const machine = (await this.deps.machines()).find((m) => m.id === machineId)
    if (machine === undefined) return this.gone(alarm, run, machineId ?? alarm.id)
    if (!this.deps.isOnline(machine.id)) return this.hold(alarm, run, machine)
    if (await this.isStale(alarm, run)) return this.expire(alarm, run)
    if (alarm.target.kind === 'conversation') return this.intoConversation(alarm, run, alarm.target.conversationId, machine)
    const { cwd } = alarm.target
    await this.serial(`${machine.id}\n${cwd}`, () => this.intoNewSession(alarm, run, machine))
  }

  private async machineOf(alarm: Alarm): Promise<string | undefined> {
    if (alarm.target.kind === 'session') return alarm.target.machineId
    return newestInChain(await this.deps.store.conversations.list(), alarm.target.conversationId)?.machineId
  }

  private async isStale(alarm: Alarm, run: AlarmRun): Promise<boolean> {
    if (alarm.schedule.kind !== 'once' || this.blocked.has(run.id)) return false
    const limits = await this.deps.limits()
    return this.deps.clock.now() - run.scheduledFor > limits.lateAfterSeconds * 1000
  }

  private async expire(alarm: Alarm, run: AlarmRun): Promise<void> {
    if (!(await this.deps.store.alarms.moveRun(run.id, ['pending', 'waiting'], { state: 'missed' }))) return
    await this.reportMissed(run, alarm)
  }

  private async reportMissed(run: AlarmRun, alarm: Alarm): Promise<void> {
    const zone = displayZone(alarm.schedule, this.deps.hubTimezone)
    await this.deps.chat.notice('alarm_missed', { title: alarm.title, time: timeText(run.scheduledFor, zone) }, { notify: true })
    this.deps.changed()
  }

  private async pause(alarm: Alarm, error: unknown): Promise<void> {
    const { store, clock, chat } = this.deps
    this.deps.failure(error)
    await store.alarms.supersedeOpen(alarm.id)
    await store.alarms.setStatus(alarm.id, 'paused', undefined, clock.now())
    await chat.notice('alarm_broken', { title: alarm.title }, { notify: true })
    this.deps.changed()
  }

  async announceRevoked(): Promise<void> {
    const revoked = await this.deps.store.alarms.takeRevoked()
    for (const { machineId, count } of revoked) {
      await this.deps.chat.notice('alarm_machine_revoked', { machine: machineId, count }, { notify: true })
    }
    if (revoked.length > 0) this.deps.changed()
  }

  private async gone(alarm: Alarm, run: AlarmRun, machineId: string): Promise<void> {
    const { store, clock, chat } = this.deps
    await store.alarms.moveRun(run.id, ['pending', 'waiting'], { state: 'failed', errorCode: 'alarm_target_gone' })
    await store.alarms.supersedeOpen(alarm.id)
    await store.alarms.setStatus(alarm.id, 'cancelled', undefined, clock.now())
    await chat.notice('alarm_target_cancelled', { title: alarm.title, machine: machineId }, { notify: true })
    this.deps.changed()
  }

  private async hold(alarm: Alarm, run: AlarmRun, machine: Machine): Promise<void> {
    const moved = await this.deps.store.alarms.moveRun(run.id, ['pending'], { state: 'waiting', machineId: machine.id })
    if (!moved) return
    await this.deps.chat.notice('alarm_queued', { title: alarm.title, machine: machine.name }, { notify: true })
    this.deps.changed()
  }

  private async park(run: AlarmRun, machineId: string): Promise<void> {
    await this.deps.store.alarms.moveRun(run.id, ['pending'], { state: 'waiting', machineId })
  }

  private async intoConversation(alarm: Alarm, run: AlarmRun, conversationId: Ulid, machine: Machine): Promise<void> {
    const { store, directory, clock } = this.deps
    const all = await store.conversations.list()
    const latest = latestLive(all, conversationId, (id) => liveSession(directory, id) !== undefined)
    if (latest === undefined) {
      if ((this.windows.get(machine.id) ?? 0) > clock.now()) return this.park(run, machine.id)
      return this.fail(alarm, run, OPEN, refuse('alarm_session_not_live'), await this.resumeButtons(alarm))
    }
    const s = liveSession(directory, latest)
    if (inputVerdict(s) === 'awaiting') return this.await(alarm, run, machine.id)
    this.blocked.delete(run.id)
    if (!(await this.begin(run, machine))) return
    const sent = this.delivery(run)
    const text = `${alarmHeader(this.deps.locale, alarm, sent, displayZone(alarm.schedule, this.deps.hubTimezone))}\n${alarm.prompt}`
    const result = await this.attempt(() => this.deps.user.userMessage({ type: 'userMessage', conversationId: latest, text }, `alarm:${alarm.id}`, true))
    if (!result.ok && result.code === 'awaiting_answer') {
      await store.alarms.moveRun(run.id, ['delivering'], { state: 'waiting', machineId: machine.id })
      return this.await(alarm, run, machine.id)
    }
    await this.finish(alarm, sent, result.ok ? { ok: true, conversationId: latest } : result)
  }

  private async resumeButtons(alarm: Alarm): Promise<ActionButton[][]> {
    if (alarm.target.kind !== 'conversation') return []
    const newest = newestInChain(await this.deps.store.conversations.list(), alarm.target.conversationId)
    return newest === undefined ? [] : [[this.deps.records.button({ type: 'session.resume', conversationId: newest.id }, { code: 'button_resume' })]]
  }

  private async await(alarm: Alarm, run: AlarmRun, machineId: string): Promise<void> {
    const now = this.deps.clock.now()
    const since = this.blocked.get(run.id) ?? now
    this.blocked.set(run.id, since)
    await this.park(run, machineId)
    const limits = await this.deps.limits()
    if (now - since <= limits.awaitTimeoutSeconds * 1000) return
    this.blocked.delete(run.id)
    await this.fail(alarm, run, OPEN, refuse('alarm_session_blocked'), [])
  }

  private async intoNewSession(alarm: Alarm, run: AlarmRun, machine: Machine): Promise<void> {
    const { target } = alarm
    if (target.kind !== 'session') throw new Error(`alarm ${alarm.id} is not a session alarm`)
    if (!(await this.begin(run, machine))) return
    const sent = this.delivery(run)
    const header = alarmHeader(this.deps.locale, alarm, sent, displayZone(alarm.schedule, this.deps.hubTimezone))
    const result = await this.attempt(() =>
      this.deps.start({
        machineId: machine.id,
        cwd: target.cwd,
        name: target.sessionName ?? alarm.title,
        prompt: `${header}\n${alarm.prompt}`,
        files: [],
        origin: `alarm:${alarm.id}`,
        provider: target.provider,
        ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
        remember: false,
      }),
    )
    await this.finish(alarm, sent, result)
  }

  private delivery(run: AlarmRun): AlarmRun {
    return { ...run, late: run.late || run.state === 'waiting', firedAt: this.deps.clock.now() }
  }

  private async attempt<T extends IntentResult>(work: () => Promise<T>): Promise<T | Refusal> {
    try {
      return await work()
    } catch (e) {
      this.deps.failure(e)
      return refuse('not_ready')
    }
  }

  private async finish(alarm: Alarm, run: AlarmRun, result: Delivered): Promise<void> {
    if (!result.ok) {
      const refusal = result.code === 'not_ready' ? refuse('alarm_delivery_unknown') : result
      return this.fail(alarm, run, DELIVERING, refusal, result.code === 'alarm_session_not_live' ? await this.resumeButtons(alarm) : [])
    }
    const { store, clock, chat } = this.deps
    const now = clock.now()
    const moved = await store.alarms.moveRun(run.id, ['delivering'], { state: 'delivered', conversationId: result.conversationId, deliveredAt: now })
    if (!moved) return
    await store.alarms.setFailures(alarm.id, 0, now)
    const notify = alarm.notifyOnFire || run.late
    if (run.late) {
      const minutes = Math.round((run.firedAt - run.scheduledFor) / MINUTE_MS)
      await chat.notice('alarm_fired_late', { title: alarm.title, minutes, skipped: run.skipped }, { notify })
    } else {
      await chat.notice('alarm_fired', { title: alarm.title }, { notify })
    }
    this.deps.changed()
  }

  private async fail(alarm: Alarm, run: AlarmRun, from: AlarmRunState[], refusal: Refusal, actions: ActionButton[][]): Promise<void> {
    const { store, clock, chat } = this.deps
    const now = clock.now()
    const moved = await store.alarms.moveRun(run.id, from, {
      state: 'failed',
      errorCode: refusal.code,
      ...(refusal.params === undefined ? {} : { errorParams: refusal.params }),
    })
    if (!moved) return
    const fresh = await store.alarms.get(alarm.id)
    if (fresh === undefined) return
    const count = fresh.consecutiveFailures + 1
    await store.alarms.setFailures(alarm.id, count, now)
    await chat.say(
      [
        noticeBlock(refusal.code === 'alarm_delivery_unknown' ? 'alarm_unsure' : 'alarm_failed', { title: alarm.title }),
        noticeBlock(refusal.code, refusal.params),
      ],
      { notify: true, actions },
    )
    const limits = await this.deps.limits()
    if (count >= limits.pauseAfterFailures && fresh.status === 'active' && alarm.schedule.kind === 'cron') {
      await store.alarms.supersedeOpen(alarm.id)
      await store.alarms.setStatus(alarm.id, 'paused', undefined, now)
      await chat.notice('alarm_auto_paused', { title: alarm.title, count }, { notify: true })
    }
    this.deps.changed()
  }
}
