import { SOCKET_CLOSE_UNAUTHORIZED } from './api/limits'
import type { Boot, SocketFrame } from './api/schemas'
import { API_QUERY, DASHBOARD_PATCH_API } from './api/version'
import { ApiFailure } from './api-client'
import type { ApiClient } from './api-client'
import { applyBoot, applyFrame, setLink } from './state'
import type { State } from './state'

export interface SocketHandlers {
  open(): void
  message(data: string): void
  close(code: number): void
}

export interface SocketHandle {
  close(): void
}

export type SocketFactory = (url: string, handlers: SocketHandlers) => SocketHandle

export interface SocketDeps {
  state: State
  api: ApiClient
  base: string
  origin: string
  factory: SocketFactory
  schedule: (run: () => void, ms: number) => () => void
  onUnauthorized: () => void
  silenceMs?: number
}

export interface SocketLink {
  stop(): void
  poke(): void
}

export const BACKOFF_START_MS = 1000
export const BACKOFF_MAX_MS = 30_000

export const FRAME_KINDS: ReadonlySet<string> = new Set(['event', 'events', 'dashboard', 'prefs', 'folders', 'devices', 'notification'])

function parseFrame(data: string): SocketFrame | undefined {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const kind = (value as { kind?: unknown }).kind
  return typeof kind === 'string' && FRAME_KINDS.has(kind) ? (value as SocketFrame) : undefined
}

function newerThan(frame: SocketFrame, seq: number): SocketFrame | undefined {
  if (frame.kind === 'event') return frame.event.seq > seq ? frame : undefined
  if (frame.kind === 'dashboard') return frame.seq > seq ? frame : undefined
  if (frame.kind === 'events') return { kind: 'events', events: frame.events.filter((event) => event.seq > seq) }
  return frame
}

async function reloaded(api: ApiClient): Promise<Boot | 'expired' | 'failed'> {
  try {
    return await api.boot()
  } catch (error) {
    return error instanceof ApiFailure && error.unauthorized ? 'expired' : 'failed'
  }
}

async function sessionValid(api: ApiClient): Promise<boolean> {
  try {
    await api.prefs()
    return true
  } catch (error) {
    return !(error instanceof ApiFailure && error.unauthorized)
  }
}

function linked(state: State, handlers: SocketHandlers): SocketHandlers {
  return {
    open: () => {
      setLink(state, 'up')
      handlers.open()
    },
    message: (data) => {
      handlers.message(data)
    },
    close: (code) => {
      setLink(state, 'down')
      handlers.close(code)
    },
  }
}

function guarded(isCurrent: () => boolean, handlers: SocketHandlers): SocketHandlers {
  return {
    open: () => {
      if (isCurrent()) handlers.open()
    },
    message: (data) => {
      if (isCurrent()) handlers.message(data)
    },
    close: (code) => {
      if (isCurrent()) handlers.close(code)
    },
  }
}

interface Watchdog {
  arm(onSilent: () => void): void
  stop(): void
}

function createWatchdog(deps: SocketDeps): Watchdog {
  let cancel: (() => void) | undefined
  const stop = (): void => {
    cancel?.()
    cancel = undefined
  }
  return {
    stop,
    arm(onSilent) {
      stop()
      if (deps.silenceMs !== undefined) cancel = deps.schedule(onSilent, deps.silenceMs)
    },
  }
}

class Connection implements SocketLink {
  private readonly watchdog: Watchdog
  private handle: SocketHandle | undefined
  private cancel: (() => void) | undefined
  private current = 0
  private attempt = 0
  private stopped = false
  private held: SocketFrame[] | undefined

  constructor(private readonly deps: SocketDeps) {
    this.watchdog = createWatchdog(deps)
    this.open()
  }

  stop(): void {
    this.stopped = true
    this.cancel?.()
    this.detach()
  }

  poke(): void {
    if (this.stopped) return
    this.cancel?.()
    this.detach()
    this.attempt = 0
    this.recheck()
  }

  private detach(): void {
    const old = this.handle
    this.handle = undefined
    this.held = undefined
    this.current += 1
    this.watchdog.stop()
    old?.close()
  }

  private onMessage(data: string): void {
    if (!this.stopped)
      this.watchdog.arm(() => {
        this.silent()
      })
    const frame = parseFrame(data)
    if (frame === undefined) return
    if (frame.kind === 'event' && frame.event.type === 'resync') this.reload()
    else if (this.held !== undefined) this.held.push(frame)
    else applyFrame(this.deps.state, frame)
  }

  private reload(): void {
    const held: SocketFrame[] = []
    this.held = held
    void reloaded(this.deps.api).then((result) => {
      if (result === 'expired') this.expire()
      else if (this.held !== held) return
      else if (result === 'failed') this.handle?.close()
      else {
        this.held = undefined
        applyBoot(this.deps.state, result)
        for (const frame of held) {
          const fresh = newerThan(frame, result.seq)
          if (fresh !== undefined) applyFrame(this.deps.state, fresh)
        }
      }
    })
  }

  private refresh(mine: number): void {
    const { api, state } = this.deps
    void Promise.all([api.folders(), api.prefs()]).then(
      ([folders, prefs]) => {
        if (mine !== this.current) return
        applyFrame(state, { kind: 'folders', folders: folders.folders, placements: folders.placements })
        applyFrame(state, { kind: 'prefs', prefs })
      },
      () => undefined,
    )
  }

  private silent(): void {
    this.detach()
    setLink(this.deps.state, 'down')
    this.lost(1006)
  }

  private lost(code: number): void {
    this.handle = undefined
    this.watchdog.stop()
    if (this.stopped) return
    if (code === SOCKET_CLOSE_UNAUTHORIZED) {
      this.expire()
      return
    }
    const delay = Math.min(BACKOFF_START_MS * 2 ** this.attempt, BACKOFF_MAX_MS)
    this.attempt += 1
    this.cancel = this.deps.schedule(() => {
      this.recheck()
    }, delay)
  }

  private expire(): void {
    this.stopped = true
    this.deps.onUnauthorized()
  }

  private recheck(): void {
    this.cancel = undefined
    if (this.stopped) return
    const mine = this.current
    void sessionValid(this.deps.api).then((valid) => {
      if (mine !== this.current) return
      if (valid) this.open()
      else this.expire()
    })
  }

  private open(): void {
    this.cancel = undefined
    if (this.stopped) return
    this.held = undefined
    this.current += 1
    const mine = this.current
    const events: SocketHandlers = {
      open: () => {
        this.attempt = 0
        this.watchdog.arm(() => {
          this.silent()
        })
        this.refresh(mine)
      },
      message: (data) => {
        this.onMessage(data)
      },
      close: (code) => {
        this.lost(code)
      },
    }
    const { state, origin, base } = this.deps
    this.handle = this.deps.factory(
      `${origin}${base}ws?since=${String(state.seq)}&${API_QUERY}=${String(DASHBOARD_PATCH_API)}`,
      guarded(() => mine === this.current, linked(state, events)),
    )
  }
}

export function connectSocket(deps: SocketDeps): SocketLink {
  return new Connection(deps)
}
