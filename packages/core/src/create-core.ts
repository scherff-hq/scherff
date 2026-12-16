import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Adapter, HubPlugin } from '@scherff/sdk'
import { assemble } from './assemble'
import type { Assembled } from './assemble'
import type { HubConfig } from './config/hub-config'
import { openStore } from './store/store'
import type { Store } from './store/store'
import { realClock } from './util/clock'
import type { Clock } from './util/clock'
import { fileLog } from './util/log'
import { createMachineRegistry } from './wire/machine-registry'
import type { MachineRegistry } from './wire/machine-registry'

export interface CoreOptions {
  home: string
  config: HubConfig
  adapters?: Adapter[]
  plugins?: HubPlugin[]
  clock?: Clock
  allowLoopbackHttp?: boolean
}

export interface Core {
  start(): Promise<{ port: number }>
  stop(): Promise<void>
  machines: MachineRegistry
}

const SWEEP_EVERY_MS = 60 * 60 * 1000

function lazyRegistry(open: () => Promise<Store>, clock: Clock): MachineRegistry {
  const registry = (): Promise<MachineRegistry> => open().then((s) => createMachineRegistry({ store: s, clock }))
  return {
    add: async (name) => (await registry()).add(name),
    list: async () => (await registry()).list(),
    revoke: async (id) => (await registry()).revoke(id),
    verify: async (token) => (await registry()).verify(token),
  }
}

function createSweeper(clock: Clock, failure: (e: unknown) => void): { start(store: Store): void; stop(): void } {
  let timer: unknown
  let stopped = false
  const schedule = (store: Store): void => {
    if (stopped) return
    timer = clock.setTimeout(() => {
      store
        .sweep(clock.now())
        .catch(failure)
        .finally(() => {
          if (!stopped) schedule(store)
        })
    }, SWEEP_EVERY_MS)
  }
  return {
    start: schedule,
    stop() {
      stopped = true
      clock.clearTimeout(timer)
    },
  }
}

export function createCore(options: CoreOptions): Core {
  const clock = options.clock ?? realClock
  const log = fileLog(join(options.home, 'hub.log'))
  const failure = log('core')
  let opened: Promise<Store> | undefined
  let store: Store | undefined
  let running: Assembled | undefined
  let started: Promise<{ port: number }> | undefined
  const sweeper = createSweeper(clock, failure)
  let stopped = false

  const open = (): Promise<Store> => {
    opened ??= (async () => {
      mkdirSync(options.home, { recursive: true, mode: 0o700 })
      const result = await openStore({
        url: options.config.database.url,
        home: options.home,
        clock,
        retention: options.config.retention,
        alarmRunsDays: options.config.alarms.runsDays,
      })
      store = result
      return result
    })()
    return opened
  }

  const machines = lazyRegistry(open, clock)

  const boot = async (): Promise<{ port: number }> => {
    const target = await open()
    await target.sweep(clock.now()).catch(failure)
    running = await assemble({
      home: options.home,
      config: options.config,
      store: target,
      registry: createMachineRegistry({ store: target, clock }),
      adapters: options.adapters ?? [],
      plugins: options.plugins ?? [],
      clock,
      log,
      ...(options.allowLoopbackHttp === undefined ? {} : { allowLoopbackHttp: options.allowLoopbackHttp }),
    })
    sweeper.start(target)
    return { port: running.port }
  }

  return {
    machines,
    start() {
      started ??= boot()
      return started
    },
    async stop() {
      if (stopped) return
      stopped = true
      sweeper.stop()
      await started?.catch(failure)
      await running?.stop()
      await opened?.catch(failure)
      await store?.close()
    },
  }
}
