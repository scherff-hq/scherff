import type { Clock } from './clock'

export function within<T>(clock: Clock, ms: number, work: Promise<T>, expired: () => Error): Promise<T> {
  let timer: unknown
  const limit = new Promise<never>((_, reject) => {
    timer = clock.setTimeout(() => {
      reject(expired())
    }, ms)
  })
  return Promise.race([work, limit]).finally(() => {
    clock.clearTimeout(timer)
  })
}
