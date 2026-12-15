export interface ChatQueue {
  run<T>(job: () => Promise<T>): Promise<T>
}

export function createChatQueue(): ChatQueue {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(job: () => Promise<T>): Promise<T> {
      const result = tail.then(job)
      tail = result.catch(() => undefined)
      return result
    },
  }
}
