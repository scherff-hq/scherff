import { useEffect, useSyncExternalStore } from 'react'
import { useHost } from '../host'
import type { LocalFiles } from '../host'

export type Transfer = { status: 'idle' } | { status: 'loading'; received: number; total: number } | { status: 'ready'; uri: string }

export interface Transfers {
  get: (fileId: string) => Transfer
  subscribe: (listener: () => void) => () => void
  probe: (fileId: string) => void
  start: (fileId: string, name: string) => Promise<string | undefined>
  cancel: (fileId: string) => void
}

const IDLE: Transfer = { status: 'idle' }

interface Cell {
  states: Map<string, Transfer>
  set: (fileId: string, next: Transfer) => void
  subscribe: (listener: () => void) => () => void
}

function createCell(): Cell {
  const states = new Map<string, Transfer>()
  const listeners = new Set<() => void>()
  return {
    states,
    set: (fileId, next) => {
      states.set(fileId, next)
      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export function createTransfers(files: LocalFiles): Transfers {
  const { states, set, subscribe } = createCell()
  const running = new Map<string, { controller: AbortController; promise: Promise<string | undefined> }>()
  const probed = new Set<string>()
  const finish = (fileId: string, c: AbortController, uri: string): string | undefined => {
    if (c.signal.aborted) return undefined
    running.delete(fileId)
    set(fileId, { status: 'ready', uri })
    return uri
  }
  const failed = (fileId: string, c: AbortController, error: unknown): string | undefined => {
    if (c.signal.aborted) return undefined
    running.delete(fileId)
    set(fileId, IDLE)
    throw error instanceof Error ? error : new Error(String(error))
  }
  return {
    get: (fileId) => states.get(fileId) ?? IDLE,
    subscribe,
    probe: (fileId) => {
      if (probed.has(fileId) || states.has(fileId)) return
      probed.add(fileId)
      files
        .cached(fileId)
        .then((uri) => {
          if (uri !== undefined && !states.has(fileId)) set(fileId, { status: 'ready', uri })
        })
        .catch(() => undefined)
    },
    start: (fileId, name) => {
      const known = states.get(fileId)
      if (known?.status === 'ready') return Promise.resolve(known.uri)
      const active = running.get(fileId)
      if (active !== undefined) return active.promise
      const controller = new AbortController()
      set(fileId, { status: 'loading', received: 0, total: 0 })
      const onProgress = (received: number, total: number): void => {
        if (!controller.signal.aborted) set(fileId, { status: 'loading', received, total })
      }
      const promise = files.fetch(fileId, name, { signal: controller.signal, onProgress }).then(
        (uri) => finish(fileId, controller, uri),
        (error: unknown) => failed(fileId, controller, error),
      )
      running.set(fileId, { controller, promise })
      return promise
    },
    cancel: (fileId) => {
      running.get(fileId)?.controller.abort()
      running.delete(fileId)
      if (states.get(fileId)?.status === 'loading') set(fileId, IDLE)
    },
  }
}

const stores = new WeakMap<LocalFiles, Transfers>()

function transfersOf(files: LocalFiles): Transfers {
  let found = stores.get(files)
  if (found === undefined) {
    found = createTransfers(files)
    stores.set(files, found)
  }
  return found
}

const NONE: Transfers = {
  get: () => IDLE,
  subscribe: () => () => undefined,
  probe: () => undefined,
  start: () => Promise.resolve(undefined),
  cancel: () => undefined,
}

export function useTransfers(): Transfers {
  const { files } = useHost()
  return files === undefined ? NONE : transfersOf(files)
}

export function useTransfer(fileId: string): Transfer {
  const transfers = useTransfers()
  useEffect(() => {
    transfers.probe(fileId)
  }, [transfers, fileId])
  return useSyncExternalStore(transfers.subscribe, () => transfers.get(fileId))
}
