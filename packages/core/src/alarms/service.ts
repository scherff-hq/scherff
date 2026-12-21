import { win32 } from 'node:path'
import { ALARM_PROMPT_MAX, ALARM_TITLE_MAX } from '@scherff/protocol'
import type { AlarmSummary } from '@scherff/protocol'
import type { Locale, Ulid } from '@scherff/sdk'
import { t } from '@scherff/sdk'
import type { AlarmsConfig } from '../config/hub-config'
import { refuse } from '../input/common'
import type { Refusal } from '../input/common'
import type { ControlChat } from '../control/chat'
import type { Links } from '../links/links'
import { DEFAULT_PROVIDER } from '../providers'
import { chainBack } from '../sessions/titles'
import type { Alarm, AlarmCreator, AlarmTarget } from '../store/alarms'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import { newUlid } from '../util/ulid'
import type { LimitsSource } from './limits'
import { displayZone, firstRun, nextAfter, resolveWhen, timeText } from './schedule'
import type { AlarmSchedule } from './schedule'
import type { AlarmWhen } from '@scherff/protocol'

export type AlarmCaller = { kind: 'user'; via: string } | { kind: 'session'; conversationId: Ulid }

export interface AlarmCreate {
  when: AlarmWhen
  prompt: string
  title?: string
  notify?: boolean
  requestKey?: string
  target:
    | { kind: 'self' }
    | { kind: 'conversation'; conversationId: Ulid }
    | { kind: 'new'; machineId?: string; cwd: string; provider?: string; accountId?: string; name?: string }
}

export interface AlarmServiceDeps {
  store: Store
  clock: Clock
  config: AlarmsConfig
  limits: LimitsSource
  links: Pick<Links, 'favorites' | 'isOnline' | 'accounts'>
  machines: () => Promise<Machine[]>
  chat: ControlChat
  locale: Locale
  accountFor(machineId: string, provider: string): Promise<string | undefined>
  changed(): void
}

const SESSION_VIA = 'mcp'

export class AlarmService {
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: AlarmServiceDeps) {}

  async create(caller: AlarmCaller, request: AlarmCreate): Promise<Alarm | Refusal> {
    const { clock, config } = this.deps
    if (!config.enabled) return refuse('alarm_disabled')
    const replayed = await this.replay(request)
    if (replayed !== undefined) return replayed
    const text = this.text(request)
    if ('ok' in text) return text
    const limits = await this.deps.limits()
    const now = clock.now()
    const target = await this.resolveTarget(caller, request.target)
    if ('ok' in target) return target
    const schedule = resolveWhen(request.when, { now, hubTimezone: config.timezone, minIntervalMinutes: limits.minIntervalMinutes })
    if ('ok' in schedule) return schedule
    const nextRunAt = firstRun(schedule, now)
    if (nextRunAt === undefined) return refuse('alarm_bad_schedule')
    const { prompt, title } = text
    const alarm: Alarm = {
      id: newUlid(clock.now()),
      title,
      status: 'active',
      target,
      prompt,
      schedule,
      nextRunAt,
      notifyOnFire: request.notify !== false,
      createdBy: this.creatorOf(caller),
      createdVia: caller.kind === 'user' ? caller.via : SESSION_VIA,
      ...(request.requestKey === undefined ? {} : { requestKey: request.requestKey }),
      consecutiveFailures: 0,
      createdAt: now,
      updatedAt: now,
    }
    const outcome = await this.exclusive(async (): Promise<Refusal | Alarm | undefined> => {
      const earlier = await this.replay(request)
      if (earlier !== undefined) return earlier
      const twin = await this.twin(alarm)
      if (twin !== undefined) return twin
      const refusal = await this.capRefusal(caller, limits, undefined)
      return refusal ?? this.insert(alarm)
    })
    if (outcome !== undefined) return outcome
    this.deps.changed()
    if (caller.kind === 'session') await this.announce(caller.conversationId, alarm)
    return alarm
  }

  async list(caller: AlarmCaller): Promise<Alarm[] | Refusal> {
    if (!this.deps.config.enabled) return refuse('alarm_disabled')
    return this.visible(caller)
  }

  async find(caller: AlarmCaller, prefix: string): Promise<Alarm | Refusal> {
    if (!this.deps.config.enabled) return refuse('alarm_disabled')
    const matches = (await this.visible(caller)).filter((a) => a.id.startsWith(prefix))
    const [only, ...rest] = matches
    if (only === undefined) return refuse('alarm_unknown')
    return rest.length > 0 ? refuse('alarm_ambiguous') : only
  }

  async pause(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm) return alarm
    if (alarm.status === 'paused') return alarm
    if (alarm.status !== 'active') return refuse('alarm_unknown')
    const { store, clock } = this.deps
    await store.alarms.supersedeOpen(id)
    await store.alarms.setStatus(id, 'paused', undefined, clock.now())
    return this.changed(id)
  }

  async resume(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm) return alarm
    if (alarm.status === 'active') return alarm
    if (alarm.status !== 'paused') return refuse('alarm_unknown')
    const { store, clock } = this.deps
    const now = clock.now()
    const next = this.nextRun(alarm.schedule, now)
    if (typeof next !== 'number') return next
    const limits = await this.deps.limits()
    const full = await this.exclusive(async () => {
      const refusal = await this.capRefusal(caller, limits, alarm)
      if (refusal === undefined) await store.alarms.setStatus(id, 'active', next, now)
      return refusal
    })
    if (full !== undefined) return full
    return this.changed(id)
  }

  async cancel(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm) return alarm
    if (alarm.status === 'cancelled') return alarm
    const { store, clock } = this.deps
    const queued = await store.alarms.supersedeOpen(id)
    if (alarm.status === 'done' && queued === 0) return alarm
    await store.alarms.setStatus(id, 'cancelled', undefined, clock.now())
    return this.changed(id)
  }

  async delete(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm) return alarm
    if (alarm.status !== 'done' && alarm.status !== 'cancelled') return refuse('alarm_not_finished')
    await this.deps.store.alarms.remove(id)
    this.deps.changed()
    return alarm
  }

  async archive(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm || alarm.archivedAt !== undefined) return alarm
    const now = this.deps.clock.now()
    await this.deps.store.alarms.setArchived(id, now, now)
    return this.changed(id)
  }

  async restore(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm || alarm.archivedAt === undefined) return alarm
    await this.deps.store.alarms.setArchived(id, undefined, this.deps.clock.now())
    return this.changed(id)
  }

  async remove(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    const alarm = await this.visibleOne(caller, id)
    if ('ok' in alarm) return alarm
    await this.deps.store.alarms.softDelete(id, this.deps.clock.now())
    this.deps.changed()
    return alarm
  }

  async archiveFinished(): Promise<number | Refusal> {
    if (!this.deps.config.enabled) return refuse('alarm_disabled')
    const archived = await this.deps.store.alarms.archiveFinished(this.deps.clock.now())
    if (archived > 0) this.deps.changed()
    return archived
  }

  summary(alarm: Alarm): AlarmSummary {
    const zone = displayZone(alarm.schedule, this.deps.config.timezone)
    return {
      id: alarm.id,
      title: alarm.title,
      recurrence: alarm.schedule.kind === 'cron' ? alarm.schedule.cron : t(this.deps.locale, 'alarm_recurrence_once'),
      state: alarm.status,
      ...(zone === undefined ? {} : { timezone: zone }),
      ...(alarm.nextRunAt === undefined ? {} : { nextRunAt: alarm.nextRunAt, nextRunLocal: timeText(alarm.nextRunAt, zone) }),
    }
  }

  private async replay(request: AlarmCreate): Promise<Alarm | undefined> {
    return request.requestKey === undefined ? undefined : this.deps.store.alarms.byRequestKey(request.requestKey)
  }

  private async twin(alarm: Alarm): Promise<Refusal | undefined> {
    const twin = await this.deps.store.alarms.findDuplicate(alarm)
    return twin === undefined ? undefined : refuse(twin.status === 'paused' ? 'alarm_duplicate_paused' : 'alarm_duplicate', { id: twin.id, title: twin.title })
  }

  private async insert(alarm: Alarm): Promise<Refusal | Alarm | undefined> {
    try {
      await this.deps.store.alarms.insert(alarm)
      return undefined
    } catch (e) {
      const earlier = alarm.requestKey === undefined ? undefined : await this.deps.store.alarms.byRequestKey(alarm.requestKey)
      const found = earlier ?? (await this.twin(alarm))
      if (found === undefined) throw e
      return found
    }
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }

  private text(request: AlarmCreate): { prompt: string; title: string } | Refusal {
    const { prompt } = request
    if (prompt.trim() === '' || prompt.length > ALARM_PROMPT_MAX) return refuse('alarm_bad_command')
    const title = (request.title ?? prompt).trim().slice(0, request.title === undefined ? this.deps.config.titleChars : undefined)
    if (title === '' || title.length > ALARM_TITLE_MAX) return refuse('alarm_bad_command')
    return { prompt, title }
  }

  private creatorOf(caller: AlarmCaller): AlarmCreator {
    return caller.kind === 'user' ? { kind: 'user' } : { kind: 'session', conversationId: caller.conversationId }
  }

  private nextRun(schedule: AlarmSchedule, now: number): number | Refusal {
    if (schedule.kind === 'once') return schedule.runAt > now ? schedule.runAt : refuse('alarm_in_past')
    return nextAfter(schedule.cron, schedule.timezone, now) ?? refuse('alarm_bad_schedule')
  }

  private async changed(id: Ulid): Promise<Alarm> {
    const alarm = await this.deps.store.alarms.get(id)
    if (alarm === undefined) throw new Error(`alarm ${id} vanished`)
    this.deps.changed()
    return alarm
  }

  private async chainOf(caller: Extract<AlarmCaller, { kind: 'session' }>): Promise<Ulid[]> {
    return chainBack(await this.deps.store.conversations.list(), caller.conversationId)
  }

  private async visible(caller: AlarmCaller): Promise<Alarm[]> {
    const all = await this.deps.store.alarms.list()
    if (caller.kind === 'user') return all
    const chain = new Set(await this.chainOf(caller))
    return all.filter((a) => a.createdBy.kind === 'session' && chain.has(a.createdBy.conversationId))
  }

  private async visibleOne(caller: AlarmCaller, id: Ulid): Promise<Alarm | Refusal> {
    if (!this.deps.config.enabled) return refuse('alarm_disabled')
    return (await this.visible(caller)).find((a) => a.id === id) ?? refuse('alarm_unknown')
  }

  private async capRefusal(
    caller: AlarmCaller,
    limits: { maxActive: number; maxActivePerSession: number },
    resuming: Alarm | undefined,
  ): Promise<Refusal | undefined> {
    const { store } = this.deps
    const own = resuming === undefined ? 0 : 1
    if ((await store.alarms.countLive()) - own >= limits.maxActive) return refuse('alarm_limit_reached', { limit: limits.maxActive })
    if (caller.kind !== 'session') return undefined
    const chain = await this.chainOf(caller)
    const counted = resuming?.createdBy.kind === 'session' && chain.includes(resuming.createdBy.conversationId) ? 1 : 0
    if ((await store.alarms.countLiveBy(chain)) - counted >= limits.maxActivePerSession) {
      return refuse('alarm_limit_reached', { limit: limits.maxActivePerSession })
    }
    return undefined
  }

  private async announce(conversationId: Ulid, alarm: Alarm): Promise<void> {
    const conversation = await this.deps.store.conversations.get(conversationId)
    if (conversation === undefined) throw new Error(`conversation ${conversationId} not found`)
    const summary = this.summary(alarm)
    await this.deps.chat.notice(
      'alarm_created_by_session',
      { session: conversation.title, title: alarm.title, recurrence: summary.recurrence, next: summary.nextRunLocal ?? '' },
      { notify: false },
    )
  }

  private async resolveTarget(caller: AlarmCaller, request: AlarmCreate['target']): Promise<AlarmTarget | Refusal> {
    const { store } = this.deps
    if (request.kind === 'self') {
      if (caller.kind === 'user') return refuse('alarm_target_required')
      return { kind: 'conversation', conversationId: caller.conversationId }
    }
    if (request.kind === 'conversation') {
      return (await store.conversations.get(request.conversationId)) === undefined
        ? refuse('alarm_unknown')
        : { kind: 'conversation', conversationId: request.conversationId }
    }
    const machineId = request.machineId ?? (await this.callerMachine(caller))
    if (machineId === undefined) return refuse('alarm_target_required')
    if (!(await this.deps.machines()).some((m) => m.id === machineId)) return refuse('no_machine')
    const cwd = this.folder(machineId, request.cwd)
    if (cwd === undefined) return refuse('alarm_unknown_folder')
    const provider = request.provider ?? DEFAULT_PROVIDER
    if (this.paidByAgent(caller, machineId, provider, request.accountId)) return refuse('action_stale')
    const accountId = request.accountId ?? (this.deps.links.isOnline(machineId) ? await this.deps.accountFor(machineId, provider) : undefined)
    return {
      kind: 'session',
      machineId,
      cwd,
      provider,
      ...(accountId === undefined ? {} : { accountId }),
      ...(request.name === undefined ? {} : { sessionName: request.name }),
    }
  }

  private paidByAgent(caller: AlarmCaller, machineId: string, provider: string, accountId: string | undefined): boolean {
    return caller.kind !== 'user' && this.deps.links.accounts(machineId, provider).some((a) => a.id === accountId && a.api !== undefined)
  }

  private async callerMachine(caller: AlarmCaller): Promise<string | undefined> {
    if (caller.kind === 'user') return undefined
    return (await this.deps.store.conversations.get(caller.conversationId))?.machineId
  }

  private folder(machineId: string, cwd: string): string | undefined {
    if (win32.isAbsolute(cwd)) return cwd
    return this.deps.links.favorites(machineId).find((f) => f.label === cwd)?.path
  }
}
