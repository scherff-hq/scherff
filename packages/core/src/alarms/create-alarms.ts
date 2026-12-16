import type { IntentResult, Locale } from '@scherff/sdk'
import type { AlarmsConfig } from '../config/hub-config'
import type { ControlChat } from '../control/chat'
import { chosenAccount } from '../control/common'
import type { Dashboard } from '../control/dashboard'
import type { SessionFlow } from '../flow/session-flow'
import { OK } from '../input/common'
import type { ActionHandlers, Refusal } from '../input/common'
import type { UserInput } from '../input/user-input'
import type { Links } from '../links/links'
import type { SessionStart } from '../plugins/launch'
import type { Records } from '../bus/records'
import type { SessionDirectory } from '../sessions/directory'
import type { Alarm } from '../store/alarms'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import { attachAgentRequests } from './agent-requests'
import { alarmCommands } from './chat'
import { alarmEntries } from './entries'
import { AlarmDispatcher } from './dispatch'
import { limitsOf } from '../config/hub-config'
import { applyLimitPatch, dropUnfitOverrides, limitsSource } from './limits'
import type { LimitsSource } from './limits'
import { AlarmScheduler } from './scheduler'
import { AlarmService } from './service'
import type { AlarmCaller } from './service'

function outcome(result: Alarm | Refusal): IntentResult {
  return 'ok' in result ? result : OK
}

const SANTRAL: AlarmCaller = { kind: 'user', via: 'santral' }

export interface AlarmsOptions {
  store: Store
  records: Records
  directory: SessionDirectory
  links: Links
  flow: SessionFlow
  clock: Clock
  config: AlarmsConfig
  locale: Locale
  machines: () => Promise<Machine[]>
  chat: ControlChat
  dashboard: Pick<Dashboard, 'schedule' | 'setAlarms'>
  user: UserInput
  start: SessionStart
  log: (scope: string) => (e: unknown) => void
}

export interface Alarms {
  service: AlarmService
  scheduler: AlarmScheduler
  dispatcher: AlarmDispatcher
  limits: LimitsSource
  actions: ActionHandlers
  attach(): () => void
  settled(): Promise<void>
  stop(): void
}

function buildDispatcher(options: AlarmsOptions, limits: LimitsSource, failure: (e: unknown) => void): AlarmDispatcher {
  const { links, config } = options
  return new AlarmDispatcher({
    store: options.store,
    records: options.records,
    clock: options.clock,
    limits,
    locale: options.locale,
    hubTimezone: config.timezone,
    directory: options.directory,
    isOnline: (machineId) => links.isOnline(machineId),
    machines: options.machines,
    chat: options.chat,
    user: options.user,
    start: options.start,
    changed: () => {
      options.dashboard.schedule()
    },
    failure,
  })
}

function buildScheduler(options: AlarmsOptions, limits: LimitsSource, dispatcher: AlarmDispatcher, failure: (e: unknown) => void): AlarmScheduler {
  return new AlarmScheduler({
    repo: options.store.alarms,
    clock: options.clock,
    sweepMs: options.config.sweepSeconds * 1000,
    limits,
    claimed: (run) => dispatcher.dispatch(run),
    missed: (run, alarm) => dispatcher.missed(run, alarm),
    rejected: (alarm, error) => dispatcher.rejected(alarm, error),
    swept: async () => {
      await dispatcher.announceRevoked()
      await dispatcher.recheck()
    },
    failure,
  })
}

function buildService(options: AlarmsOptions, limits: LimitsSource, changed: () => void): AlarmService {
  const { store, links } = options
  return new AlarmService({
    store,
    clock: options.clock,
    config: options.config,
    limits,
    links,
    machines: options.machines,
    chat: options.chat,
    locale: options.locale,
    accountFor: async (machineId, provider) => (await chosenAccount({ store }, machineId, links.accounts(machineId, provider), provider))?.id,
    changed,
  })
}

function buildActions(options: AlarmsOptions, service: AlarmService, changed: () => void): ActionHandlers {
  return {
    'alarm.pause': async (a) => outcome(await service.pause(SANTRAL, a.alarmId)),
    'alarm.resume': async (a) => outcome(await service.resume(SANTRAL, a.alarmId)),
    'alarm.cancel': async (a) => outcome(await service.cancel(SANTRAL, a.alarmId)),
    'alarm.delete': async (a) => outcome(await service.delete(SANTRAL, a.alarmId)),
    'alarm.archive': async (a) => outcome(await service.archive(SANTRAL, a.alarmId)),
    'alarm.restore': async (a) => outcome(await service.restore(SANTRAL, a.alarmId)),
    'alarm.remove': async (a) => outcome(await service.remove(SANTRAL, a.alarmId)),
    'alarm.archiveFinished': async () => {
      const archived = await service.archiveFinished()
      return typeof archived === 'number' ? OK : archived
    },
    'alarm.settings': async (a) => {
      const applied = await applyLimitPatch(options.store.alarms, options.config, a.patch)
      if ('ok' in applied) return applied
      changed()
      return OK
    },
  }
}

async function vetLimits(options: AlarmsOptions, failure: (e: unknown) => void): Promise<void> {
  try {
    for (const field of await dropUnfitOverrides(options.store.alarms, options.config)) {
      await options.chat.notice('alarm_limits_dropped', { field }, { notify: true })
    }
  } catch (e) {
    failure(e)
  }
}

function recoverThenStart(options: AlarmsOptions, dispatcher: AlarmDispatcher, scheduler: AlarmScheduler, failure: (e: unknown) => void): Promise<void> {
  return vetLimits(options, failure)
    .then(() => dispatcher.announceRevoked().catch(failure))
    .then(() => dispatcher.recover())
    .catch(async (e: unknown) => {
      failure(e)
      await options.chat.notice('alarm_recovery_failed', undefined, { notify: true })
    })
    .catch(failure)
    .then(() => {
      scheduler.start()
    })
}

export function createAlarms(options: AlarmsOptions): Alarms {
  const failure = options.log('alarms')
  const limits = limitsSource(options.store.alarms, options.config)
  const startup = new Set<Promise<void>>()
  const dispatcher = buildDispatcher(options, limits, failure)
  const scheduler = buildScheduler(options, limits, dispatcher, failure)
  const changed = (): void => {
    scheduler.rearm()
    options.dashboard.schedule()
  }
  const service = buildService(options, limits, changed)
  options.user.extend(alarmCommands({ service, records: options.records, store: options.store, locale: options.locale }))
  options.dashboard.setAlarms({
    entries: async () => alarmEntries(options.store, await options.machines(), (machineId) => options.links.isOnline(machineId)),
    settings: async () => ({ defaults: limitsOf(options.config), effective: await limits() }),
  })
  const kick = (): Promise<void> => {
    dispatcher.recheck().catch(failure)
    return Promise.resolve()
  }
  if (options.config.enabled) options.flow.extend({ onConnected: kick, afterDone: kick, onEnded: kick })
  return {
    service,
    scheduler,
    dispatcher,
    limits,
    actions: buildActions(options, service, changed),
    attach() {
      const detach = options.config.enabled
        ? options.links.onMessage('hello', (machineId) => {
            dispatcher.machineBack(machineId).catch(failure)
          })
        : () => undefined
      const detachRequests = attachAgentRequests({ ...options, service, failure })
      if (options.config.enabled) {
        const starting = recoverThenStart(options, dispatcher, scheduler, failure).finally(() => startup.delete(starting))
        startup.add(starting)
      }
      return () => {
        detach()
        detachRequests()
        scheduler.stop()
      }
    },
    async settled() {
      await Promise.all([...startup])
      await scheduler.settled()
      await dispatcher.settled()
    },
    stop() {
      scheduler.stop()
    },
  }
}
