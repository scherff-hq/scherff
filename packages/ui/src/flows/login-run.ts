import { loginOutcome, notice, pendingLink, perform, safeHref, setLogin, subscribe, ui } from '@scherff/client'
import type { ActionEnv, LoginFlow, PendingLink } from '@scherff/client'
import { fresh, finished, relinked, relinking, retryLogin, sendCode } from './LoginSend'
import type { LoginView, ViewStore } from './LoginSend'

export interface LoginRun {
  subscribe: (listener: () => void) => () => void
  snapshot: () => LoginView | undefined
  setCode: (text: string) => void
  send: () => void
  retry: () => void
  close: () => void
  clear: () => void
  dispose: () => void
}

class Run implements LoginRun {
  private readonly listeners = new Set<() => void>()
  private view: LoginView | undefined
  private generation = 0
  private seen = false
  private ended = false
  private relink = false
  private cardId = ''
  readonly dispose: () => void

  constructor(private readonly env: ActionEnv) {
    this.dispose = subscribe(env.state, this.paint)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  snapshot = (): LoginView | undefined => this.view

  setCode = (text: string): void => {
    if (this.view === undefined) return
    this.view = { ...this.view, code: text }
    this.emit()
  }

  send = (): void => {
    const flow = this.env.state.login
    if (this.view === undefined || flow === undefined) return
    const mine = this.generation
    sendCode(
      this.env,
      flow,
      this.store(),
      () => mine === this.generation,
      (failure) => {
        this.ended = true
        finished(this.store(), failure.text)
      },
    )
  }

  retry = (): void => {
    const flow = this.env.state.login
    if (this.view === undefined || flow === undefined) return
    const mine = this.generation
    retryLogin(
      this.env,
      flow,
      this.store(),
      () => mine === this.generation,
      () => {
        this.ended = false
        this.seen = false
        this.relink = true
        this.paintLink(undefined)
        relinking(this.store())
      },
    )
  }

  close = (): void => {
    if (this.view?.sent === true) return
    const { state } = this.env
    const flow = state.login
    const pending = pendingLink(state)
    const over = this.ended
    this.reset()
    if (flow === undefined) return
    setLogin(state, undefined)
    if (!over) this.cancelLogin(flow, pending)
  }

  clear = (): void => {
    this.reset()
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  private store(): ViewStore {
    const mine = this.generation
    return {
      get: () => {
        if (this.view === undefined) throw new Error('no login view')
        return this.view
      },
      patch: (change) => {
        if (this.view === undefined || mine !== this.generation) return
        this.view = { ...this.view, ...change }
        this.emit()
      },
    }
  }

  private reset(): void {
    this.generation += 1
    this.view = undefined
    this.seen = false
    this.ended = false
    this.relink = false
    this.emit()
  }

  private paintLink(pending: PendingLink | undefined): void {
    if (this.view === undefined) return
    const href = pending === undefined ? undefined : safeHref(pending.url)
    this.view = { ...this.view, link: pending?.url ?? '', href, userCode: pending?.userCode }
    this.emit()
  }

  private cancelLogin(flow: LoginFlow, pending: PendingLink | undefined): void {
    if (flow.kind !== 'account') return
    const action = pending?.cancel?.action ?? { type: 'account.loginCancel' as const, machineId: flow.machineId, provider: flow.provider }
    void perform(this.env, action)
  }

  private settle(flow: LoginFlow): void {
    const { state } = this.env
    const watched = this.view?.sent === true || this.view?.userCode !== undefined
    const outcome = watched ? loginOutcome(state, flow, this.cardId) : undefined
    if (this.view?.sent === true && outcome === undefined) return
    if (this.view === undefined || outcome === undefined || outcome.ok) {
      if (outcome?.ok === true) this.env.toast(ui('login.done'))
      this.reset()
      setLogin(state, undefined)
      return
    }
    this.ended = true
    const plain = outcome.code === 'provider_login_failed_reason'
    finished(this.store(), notice(state.locale, plain ? 'provider_login_failed' : outcome.code, outcome.params))
  }

  private open(flow: LoginFlow): void {
    this.generation += 1
    this.view = fresh(flow)
    this.emit()
  }

  private readonly paint = (): void => {
    const { state } = this.env
    const flow = state.login
    if (flow === undefined) {
      if (this.view !== undefined) this.reset()
      return
    }
    if (this.ended) return
    const pending = pendingLink(state)
    if (pending !== undefined) {
      this.seen = true
      this.cardId = pending.message.id
      state.loginCards.add(this.cardId)
      if (this.relink && this.view !== undefined) {
        this.relink = false
        relinked(this.store())
      }
    } else if (this.seen) {
      this.settle(flow)
      return
    }
    if (this.view === undefined) this.open(flow)
    this.paintLink(pending)
  }
}

export function createLoginRun(env: ActionEnv): LoginRun {
  return new Run(env)
}
