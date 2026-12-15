import { API_VERSION, ApiFailure, BACKOFF_MAX_MS, BACKOFF_START_MS, applyBoot, connectSocket, setLink } from '@scherff/client'
import type { Boot, SocketFactory, SocketLink } from '@scherff/client'
import type { Session } from '../session'
import { RETRY_BOOT, SOCKET_SILENCE_MS } from './lifecycle'

export type Phase = 'booting' | 'login' | 'failed' | 'ready'

export interface Connection {
  pause(): void
  resume(): void
  stop(): void
}

export interface ConnectionDeps {
  session: Session
  factory: SocketFactory
  socketBase: string
  setPhase: (phase: Phase) => void
  retry?: boolean
}

class Running implements Connection {
  private run = 0
  private attempt = 0
  private booted = false
  private closed = false
  private link: SocketLink | undefined
  private cancelRetry: (() => void) | undefined
  private readonly retry: boolean

  constructor(private readonly deps: ConnectionDeps) {
    this.retry = deps.retry ?? RETRY_BOOT
    this.start()
  }

  pause(): void {
    this.stopRetry()
    this.run += 1
    if (!this.booted) return
    this.link?.stop()
    this.link = undefined
    setLink(this.deps.session.state, 'down')
  }

  resume(): void {
    if (this.closed) return
    if (!this.booted) {
      this.attempt = 0
      this.start()
    } else if (this.link === undefined) this.openLink()
    else this.link.poke()
  }

  stop(): void {
    this.closed = true
    this.stopRetry()
    this.link?.stop()
    this.link = undefined
  }

  private stopRetry(): void {
    this.cancelRetry?.()
    this.cancelRetry = undefined
  }

  private shut(mine: number): boolean {
    return this.closed || mine !== this.run
  }

  private openLink(): void {
    const { session, factory, socketBase } = this.deps
    this.link = connectSocket({
      state: session.state,
      api: session.api,
      base: '/',
      origin: socketBase,
      factory,
      schedule: session.schedule,
      onUnauthorized: session.unauthorized,
      ...(SOCKET_SILENCE_MS === undefined ? {} : { silenceMs: SOCKET_SILENCE_MS }),
    })
  }

  private start(): void {
    if (this.closed || this.booted) return
    this.stopRetry()
    this.run += 1
    const mine = this.run
    this.deps.session.api.boot().then(
      (snapshot) => {
        if (!this.shut(mine)) this.loaded(snapshot)
      },
      (error: unknown) => {
        if (!this.shut(mine)) this.failed(error)
      },
    )
  }

  private loaded(snapshot: Boot): void {
    const { session, setPhase } = this.deps
    if (snapshot.apiVersion !== undefined && snapshot.apiVersion > API_VERSION && session.host.onOutdated !== undefined) {
      session.host.onOutdated()
      return
    }
    applyBoot(session.state, snapshot)
    this.booted = true
    this.attempt = 0
    setPhase('ready')
    this.openLink()
  }

  private failed(error: unknown): void {
    const { session, setPhase } = this.deps
    if (error instanceof ApiFailure && error.unauthorized) {
      session.unauthorized()
      return
    }
    if (!this.retry) {
      setPhase('failed')
      return
    }
    setLink(session.state, 'down')
    this.cancelRetry = session.schedule(
      () => {
        this.start()
      },
      Math.min(BACKOFF_START_MS * 2 ** this.attempt, BACKOFF_MAX_MS),
    )
    this.attempt += 1
  }
}

export function openConnection(deps: ConnectionDeps): Connection {
  return new Running(deps)
}
