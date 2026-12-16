import type { Schedule } from '../session'

const PRESENCE_REFRESH_MS = 20_000
const INPUT_WAKE_MS = 30_000

export interface IdleClock {
  touch(): boolean
  seconds(): number
}

export function createIdleClock(now: () => number = Date.now): IdleClock {
  let last = now()
  return {
    touch() {
      const woke = now() - last >= INPUT_WAKE_MS
      last = now()
      return woke
    },
    seconds: () => Math.floor((now() - last) / 1000),
  }
}

export interface PresenceDeps {
  report: (visible: boolean, idleSeconds: number) => Promise<void>
  away: () => boolean
  idle: () => number
  watch: (changed: () => void) => () => void
  schedule: Schedule
  refreshMs?: number
}

export function startPresence(deps: PresenceDeps): () => void {
  const refreshMs = deps.refreshMs ?? PRESENCE_REFRESH_MS
  let cancel: (() => void) | undefined
  let stopped = false

  const send = (visible: boolean): void => {
    deps.report(visible, visible ? deps.idle() : 0).catch(() => undefined)
  }
  const tick = (): void => {
    cancel?.()
    cancel = undefined
    if (stopped) return
    const visible = !deps.away()
    send(visible)
    if (visible) cancel = deps.schedule(tick, refreshMs)
  }

  const unwatch = deps.watch(tick)
  tick()
  return () => {
    stopped = true
    cancel?.()
    unwatch()
    send(false)
  }
}
