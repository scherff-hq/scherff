import { USAGE_FAIL_TTL_MS, USAGE_TTL_MS } from '../accounts/usage-monitor'
import type { Clock } from '../util/clock'

const TRANSCRIPT_PUMP_MS = 1000
const MENU_WATCH_MS = 1000

export interface TimerHost {
  clock: Clock
  usage: { refresh(force?: boolean): void }
  models?: { refresh(force?: boolean): Promise<void> }
  prices?: { refresh(): Promise<void> }
  connections?: { sweep(): void }
  interrupted?: { sweep(): void }
  pump(): void
  menus(): Promise<void>
  jobs?: { tick(): void; everyMs: number }
  onError(e: unknown): void
}

type Slot = 'usage' | 'retry' | 'pump' | 'menus' | 'jobs'

export class AgentTimers {
  private stopped = true
  private readonly handles = new Map<Slot, unknown>()

  constructor(private readonly host: TimerHost) {}

  start(): void {
    this.stopped = false
    this.refreshModels(true)
    this.refreshPrices()
    this.scheduleUsage()
    this.later('retry', USAGE_FAIL_TTL_MS, () => {
      this.tickUsage()
    })
    this.later('pump', TRANSCRIPT_PUMP_MS, () => {
      this.pumpTranscripts()
    })
    this.later('menus', MENU_WATCH_MS, () => {
      this.watchMenus()
    })
    this.scheduleJobs()
  }

  stop(): void {
    this.stopped = true
    for (const handle of this.handles.values()) this.host.clock.clearTimeout(handle)
    this.handles.clear()
  }

  private later(slot: Slot, ms: number, fn: () => void): void {
    const handle = this.host.clock.setTimeout(fn, ms)
    ;(handle as { unref?: () => void } | undefined)?.unref?.()
    this.handles.set(slot, handle)
  }

  private scheduleJobs(): void {
    const { jobs } = this.host
    if (jobs === undefined) return
    this.later('jobs', jobs.everyMs, () => {
      if (this.stopped) return
      try {
        jobs.tick()
      } catch (e) {
        this.host.onError(e)
      }
      this.scheduleJobs()
    })
  }

  private scheduleUsage(): void {
    if (this.stopped) return
    this.host.usage.refresh(true)
    this.later('usage', USAGE_TTL_MS, () => {
      this.scheduleUsage()
    })
  }

  private refreshModels(force: boolean): void {
    this.host.models?.refresh(force).catch((e: unknown) => {
      this.host.onError(e)
    })
  }

  private refreshPrices(): void {
    this.host.prices?.refresh().catch((e: unknown) => {
      this.host.onError(e)
    })
  }

  private tickUsage(): void {
    if (this.stopped) return
    this.host.usage.refresh()
    this.host.connections?.sweep()
    this.host.interrupted?.sweep()
    this.refreshModels(false)
    this.refreshPrices()
    this.later('retry', USAGE_FAIL_TTL_MS, () => {
      this.tickUsage()
    })
  }

  private pumpTranscripts(): void {
    if (this.stopped) return
    try {
      this.host.pump()
    } catch (e) {
      this.host.onError(e)
    }
    this.later('pump', TRANSCRIPT_PUMP_MS, () => {
      this.pumpTranscripts()
    })
  }

  private watchMenus(): void {
    if (this.stopped) return
    this.host.menus().then(
      () => {
        this.again()
      },
      (e: unknown) => {
        this.host.onError(e)
        this.again()
      },
    )
  }

  private again(): void {
    if (this.stopped) return
    this.later('menus', MENU_WATCH_MS, () => {
      this.watchMenus()
    })
  }
}
