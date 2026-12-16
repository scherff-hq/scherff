import { createContext, useContext, useSyncExternalStore } from 'react'
import { setLocale, subscribe } from '@scherff/client'
import type { ApiClient, DraftStorage, History, Outbox, Shown, SocketFactory, State } from '@scherff/client'
import type { Locale } from '@scherff/sdk/browser'
import type { UiHost } from './host'
import type { TerminalControl } from './terminal/control'

export type Schedule = (run: () => void, ms: number) => () => void

export interface AppDeps {
  fetch?: typeof fetch
  factory?: SocketFactory
  schedule?: Schedule
  language?: string
  watchActive?: (change: (active: boolean) => void) => () => void
  retryBoot?: boolean
  onSession?: (session: Session) => void
}

export interface Session {
  state: State
  api: ApiClient
  host: UiHost
  storage: DraftStorage | undefined
  schedule: Schedule
  toast: (text: Shown) => void
  leave: () => void
  unauthorized: () => void
  away: () => boolean
  phone: () => boolean
  navigate: (url: string) => void
  history: History
  outbox: Outbox
  watchOutbox: (listener: () => void) => () => void
  terminal: TerminalControl
}

export const SessionContext = createContext<Session | undefined>(undefined)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (session === undefined) throw new Error('useSession needs a SessionContext provider')
  return session
}

export function useAppState<T>(select: (state: State) => T): T {
  const { state } = useSession()
  return useSyncExternalStore(
    (listener) => subscribe(state, listener),
    () => select(state),
  )
}

export const timeoutSchedule: Schedule = (run, ms) => {
  const handle = setTimeout(run, ms)
  return () => {
    clearTimeout(handle)
  }
}

export function changeLocale(state: State, locale: Locale): void {
  setLocale(state, locale)
}
