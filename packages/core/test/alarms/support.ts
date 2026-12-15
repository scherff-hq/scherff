import type { AlarmLimits, Locale, PluginSessionStarted, Ulid } from '@scherff/sdk'
import { alarmsConfigSchema, newUlid } from '../../src/index'
import type { Alarm, AlarmRun } from '../../src/index'
import { createAlarms } from '../../src/alarms/create-alarms'
import type { Alarms } from '../../src/alarms/create-alarms'
import type { AlarmsConfig } from '../../src/config/hub-config'
import type { StartRequest } from '../../src/plugins/launch'
import { controlRig, live } from '../control/support'
import type { ControlRig, ControlRigOptions } from '../control/support'
import { manualClock } from '../input/support'
import type { ManualClock } from '../input/support'
import type { StoreEnv } from '../support/stores'

export interface AlarmRig extends ControlRig {
  clock: ManualClock
  alarms: Alarms
  starts: StartRequest[]
  config: AlarmsConfig
  startResult: { value: (request: StartRequest) => Promise<PluginSessionStarted> }
}

export interface AlarmRigOptions {
  config?: Partial<AlarmsConfig>
  limits?: Partial<AlarmLimits>
  locale?: Locale
  control?: ControlRigOptions['config']
}

export async function alarmRig(env: StoreEnv, options: AlarmRigOptions = {}): Promise<AlarmRig> {
  const clock = manualClock()
  const r = await controlRig(env, { clock, ...(options.control === undefined ? {} : { config: options.control }) })
  const config = alarmsConfigSchema.parse({ timezone: 'UTC', ...options.limits, ...options.config })
  const starts: StartRequest[] = []
  const startResult: AlarmRig['startResult'] = {
    value: () => Promise.resolve({ ok: true, conversationId: newUlid(clock.now()) }),
  }
  const alarms = createAlarms({
    store: r.store,
    records: r.records,
    directory: r.directory,
    links: r.links,
    flow: r.flow,
    clock,
    config,
    locale: options.locale ?? 'en',
    machines: () => Promise.resolve(r.machines),
    chat: r.control.chat,
    dashboard: r.control.dashboard,
    user: r.input.user,
    start: (request) => {
      starts.push(request)
      return startResult.value(request)
    },
    log: () => (e) => r.logged.push(e),
  })
  return { ...r, clock, alarms, starts, config, startResult }
}

export function alarmOf(rig: AlarmRig, over: Partial<Alarm> = {}): Alarm {
  const now = rig.clock.now()
  return {
    id: newUlid(now),
    title: 'ping',
    status: 'active',
    target: { kind: 'conversation', conversationId: newUlid(now) },
    prompt: 'check the build',
    schedule: { kind: 'once', runAt: now },
    nextRunAt: now,
    notifyOnFire: true,
    createdBy: { kind: 'user' },
    createdVia: 'test',
    consecutiveFailures: 0,
    createdAt: now,
    updatedAt: now,
    ...over,
  }
}

export async function fire(rig: AlarmRig, alarm: Alarm): Promise<AlarmRun> {
  await rig.store.alarms.insert(alarm)
  await rig.alarms.scheduler.tick()
  const run = await rig.store.alarms.latestRun(alarm.id)
  if (run === undefined) throw new Error('the alarm produced no run')
  return run
}

export async function runOf(rig: AlarmRig, run: AlarmRun): Promise<AlarmRun> {
  const found = (await rig.store.alarms.runs(run.alarmId)).find((x) => x.id === run.id)
  if (found === undefined) throw new Error('run vanished')
  return found
}

export async function claimRun(rig: AlarmRig, alarm: Alarm, state: AlarmRun['state'] = 'pending'): Promise<AlarmRun> {
  await rig.store.alarms.insert(alarm)
  const now = rig.clock.now()
  const run = await rig.store.alarms.claim({
    alarmId: alarm.id,
    due: now,
    next: undefined,
    status: 'done',
    now,
    run: { id: newUlid(now), scheduledFor: now, late: false, skipped: 0, state },
  })
  if (run === undefined) throw new Error('claim failed')
  return run
}

export async function attached(rig: AlarmRig): Promise<void> {
  rig.alarms.attach()
  await rig.alarms.settled()
  rig.alarms.scheduler.stop()
}

export async function noticesOf(rig: AlarmRig, code: string) {
  return (await rig.control_()).filter((m) => m.blocks.some((b) => b.type === 'notice' && b.code === code))
}

export const onSession = (r: AlarmRig, key: string): Ulid => r.conversation(key)

export async function idle(env: Parameters<typeof alarmRig>[0], options: Parameters<typeof alarmRig>[1] = {}) {
  const r = await alarmRig(env, options)
  await r.up('mac', { sessions: [live('t1')] })
  return { r, conversationId: onSession(r, 't1@mac') }
}

export async function alarmTexts(r: AlarmRig): Promise<string[]> {
  const sent = (await r.all('t1@mac')).filter((m) => m.origin?.startsWith('alarm:') === true && m.deletedAt === undefined)
  return sent.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'markdown' ? [b.text] : [])))
}

export const toConversation = (conversationId: Ulid) => ({ target: { kind: 'conversation' as const, conversationId } })
