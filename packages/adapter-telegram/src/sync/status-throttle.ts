const STATUS_WINDOW_MS = 1500

export interface StatusThrottleConfig {
  now: () => number
  sleep: (ms: number) => Promise<void>
  onError: (error: unknown) => void
  windowMs?: number
}

export interface StatusThrottle<T> {
  touch(key: string): void
  submit(key: string, value: T, run: (value: T) => Promise<void>): Promise<void>
  forget(key: string): void
  stop(): void
}

interface Slot<T> {
  at: number
  waiting: boolean
  pending?: T | undefined
}

export function createStatusThrottle<T>(config: StatusThrottleConfig): StatusThrottle<T> {
  const windowMs = config.windowMs ?? STATUS_WINDOW_MS
  const slots = new Map<string, Slot<T>>()
  let stopped = false

  async function flush(key: string, slot: Slot<T>, run: (value: T) => Promise<void>): Promise<void> {
    await config.sleep(Math.max(windowMs - (config.now() - slot.at), 0))
    slot.waiting = false
    if (stopped || slots.get(key) !== slot || slot.pending === undefined) return
    const latest = slot.pending
    slot.pending = undefined
    slot.at = config.now()
    try {
      await run(latest)
    } catch (error) {
      config.onError(error)
    }
  }

  return {
    touch(key) {
      slots.set(key, { at: config.now(), waiting: false })
    },
    submit(key, value, run) {
      const slot = slots.get(key)
      if (slot === undefined || (!slot.waiting && config.now() - slot.at >= windowMs)) {
        slots.set(key, { at: config.now(), waiting: false })
        return run(value)
      }
      slot.pending = value
      if (!slot.waiting) {
        slot.waiting = true
        void flush(key, slot, run)
      }
      return Promise.resolve()
    },
    forget(key) {
      slots.delete(key)
    },
    stop() {
      stopped = true
    },
  }
}
