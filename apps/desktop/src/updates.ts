export interface PendingUpdate {
  download: () => Promise<void>
  install: () => Promise<void>
}

export interface UpdateSource {
  check: (origin: string) => Promise<PendingUpdate | null>
  restart: () => Promise<void>
}

type UpdateOutcome = 'ready' | 'current'

export interface Updates {
  ready: () => boolean
  subscribe: (listener: () => void) => () => void
  check: (origin: string) => Promise<UpdateOutcome>
  restart: () => Promise<void>
}

export function createUpdates(source: UpdateSource): Updates {
  const listeners = new Set<() => void>()
  let pending: PendingUpdate | undefined
  let downloaded = false
  let running: Promise<UpdateOutcome> | undefined

  async function run(origin: string): Promise<UpdateOutcome> {
    if (downloaded) return 'ready'
    const found = await source.check(origin)
    if (found === null) return 'current'
    await found.download()
    pending = found
    downloaded = true
    listeners.forEach((listener) => {
      listener()
    })
    return 'ready'
  }

  return {
    ready: () => downloaded,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    check(origin) {
      running ??= run(origin).finally(() => {
        running = undefined
      })
      return running
    },
    async restart() {
      if (pending === undefined) throw new Error('no update is ready')
      await pending.install()
      await source.restart()
    },
  }
}
