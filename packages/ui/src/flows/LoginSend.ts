import { attempt, ui } from '@scherff/client'
import type { ActionEnv, Failure, LoginFlow } from '@scherff/client'

interface LoginStatus {
  state: 'none' | 'busy' | 'error'
  text: string
}

export interface LoginView {
  flow: LoginFlow
  link: string
  href: string | undefined
  code: string
  userCode: string | undefined
  codeHidden: boolean
  sendHidden: boolean
  retryHidden: boolean
  retryDisabled: boolean
  sent: boolean
  status: LoginStatus
  focus: number
}

export interface ViewStore {
  get: () => LoginView
  patch: (change: Partial<LoginView>) => void
}

export function fresh(flow: LoginFlow): LoginView {
  return {
    flow,
    link: '',
    href: undefined,
    code: '',
    userCode: undefined,
    codeHidden: false,
    sendHidden: false,
    retryHidden: true,
    retryDisabled: false,
    sent: false,
    status: { state: 'none', text: '' },
    focus: 1,
  }
}

function lock(store: ViewStore, locked: boolean): void {
  store.patch({ sent: locked, status: locked ? { state: 'busy', text: ui('login.verifying') } : { state: 'none', text: '' } })
}

function fail(store: ViewStore, text: string): void {
  lock(store, false)
  store.patch({ code: '', status: { state: 'error', text }, focus: store.get().focus + 1 })
}

export function finished(store: ViewStore, text: string): void {
  lock(store, false)
  store.patch({ code: '', userCode: undefined, codeHidden: true, sendHidden: true, retryHidden: false, status: { state: 'error', text } })
}

export function relinking(store: ViewStore): void {
  store.patch({ retryHidden: true, codeHidden: true, sendHidden: true, status: { state: 'busy', text: ui('login.waiting') } })
}

export function relinked(store: ViewStore): void {
  store.patch({ codeHidden: false, sendHidden: false, status: { state: 'none', text: '' }, focus: store.get().focus + 1 })
}

export function sendCode(env: ActionEnv, flow: LoginFlow, store: ViewStore, alive: () => boolean, gone: (failure: Failure) => void): void {
  const view = store.get()
  const value = view.code.replace(/\s+/g, '')
  if (value === '' || view.sent) return
  lock(store, true)
  const type = flow.kind === 'account' ? 'account.loginCode' : 'provider.loginCode'
  void attempt(env, { type, machineId: flow.machineId, provider: flow.provider, code: value }).then((failure) => {
    if (!alive()) return
    if (failure === undefined) store.patch({ code: '' })
    else if (failure.code === 'login_gone') gone(failure)
    else fail(store, failure.text)
  })
}

export function retryLogin(env: ActionEnv, flow: LoginFlow, store: ViewStore, alive: () => boolean, restarted: () => void): void {
  const type = flow.kind === 'account' ? 'account.loginStart' : 'provider.login'
  store.patch({ retryDisabled: true })
  const which =
    flow.kind === 'provider'
      ? { ...(flow.add === true ? { add: true as const } : {}), ...(flow.accountId === undefined ? {} : { accountId: flow.accountId }) }
      : {}
  void attempt(env, { type, machineId: flow.machineId, provider: flow.provider, ...which }).then((failure) => {
    if (!alive()) return
    store.patch({ retryDisabled: false })
    if (failure === undefined) restarted()
    else store.patch({ status: { state: 'error', text: failure.text } })
  })
}
