import type { Clock } from '../util/clock'

export const SWITCH_STOP_TIMEOUT_MS = 15_000

interface Waiter {
  settle(): void
  cancel(): void
}

export class GoneWaiters {
  private readonly waiters = new Map<string, Set<Waiter>>()

  constructor(private readonly clock: Clock) {}

  wait(key: string, connected: boolean): Promise<void> {
    if (!connected) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const set = this.waiters.get(key) ?? new Set<Waiter>()
      this.waiters.set(key, set)
      const forget = (): void => {
        this.clock.clearTimeout(timer)
        set.delete(waiter)
        if (set.size === 0) this.waiters.delete(key)
      }
      const waiter: Waiter = {
        settle: () => {
          this.clock.clearTimeout(timer)
          resolve()
        },
        cancel: () => {
          forget()
          reject(new Error(`session ${key} was still running when the hub stopped`))
        },
      }
      const timer = this.clock.setTimeout(() => {
        forget()
        reject(new Error(`session ${key} did not stop in ${String(SWITCH_STOP_TIMEOUT_MS)} ms`))
      }, SWITCH_STOP_TIMEOUT_MS)
      set.add(waiter)
    })
  }

  settle(key: string): void {
    const set = this.waiters.get(key)
    if (set === undefined) return
    this.waiters.delete(key)
    for (const waiter of set) waiter.settle()
  }

  dispose(): void {
    const all = [...this.waiters.values()].flatMap((set) => [...set])
    this.waiters.clear()
    for (const waiter of all) waiter.cancel()
  }
}
