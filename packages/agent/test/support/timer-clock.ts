import type { Clock } from '../../src/index'

export const flush = async (): Promise<void> => {
  for (let i = 0; i < 500; i++) await Promise.resolve()
}

export class TimerClock implements Clock {
  t = 10_000
  private seq = 0
  private timers = new Map<number, { at: number; fn: () => void }>()
  now = () => this.t
  setTimeout(fn: () => void, ms: number) {
    this.seq += 1
    this.timers.set(this.seq, { at: this.t + ms, fn })
    return this.seq
  }
  clearTimeout(handle: unknown) {
    this.timers.delete(handle as number)
  }
  async advance(ms: number) {
    const end = this.t + ms
    for (;;) {
      const due = [...this.timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      this.timers.delete(due[0])
      this.t = due[1].at
      due[1].fn()
      await flush()
    }
    this.t = end
    await flush()
  }
}
