export interface Serial {
  (key: string, fn: () => Promise<void>): Promise<void>
  settled(): Promise<void>
}

export function createSerial(onError: (e: unknown) => void): Serial {
  const tails = new Map<string, Promise<void>>()
  const run = (key: string, fn: () => Promise<void>): Promise<void> => {
    const next = (tails.get(key) ?? Promise.resolve()).then(fn).catch(onError)
    tails.set(key, next)
    void next.then(() => {
      if (tails.get(key) === next) tails.delete(key)
    })
    return next
  }
  const settled = async (): Promise<void> => {
    while (tails.size > 0) await Promise.all([...tails.values()])
  }
  return Object.assign(run, { settled })
}
