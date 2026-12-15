import { createTerminalControl } from '../src/terminal/control'
import { act } from 'react'
import { setUiLocale } from '@scherff/client'
import { ScherffApp } from '../src/App'
import { HostContext } from '../src/host'
import { SessionContext } from '../src/session'
import type { AppDeps, Session } from '../src/session'
import { ToastProvider } from '../src/shell/Toast'
import { bootPayload, fakeApi, fakeSockets, manualTimers, ORIGIN } from '../../client/test/support'
import { applyBoot, createApiClient, createState } from '@scherff/client'
import { chatDeps } from './chatDeps'
import { fakeHost } from './host'
import type { UiHost } from '../src/host'
import { renderUi } from './render'
import type { RenderUiOptions, UiRender } from './render'

export { bootPayload, fakeApi, fakeSockets, manualTimers, ORIGIN }
export { conversation, message, ulid } from '../../client/test/support'

export async function flush(): Promise<void> {
  for (let round = 0; round < 6; round += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

export function hubHost() {
  return fakeHost({ hub: { origin: ORIGIN, auth: 'cookie' } })
}

export interface Booted {
  view: UiRender
  fake: ReturnType<typeof fakeApi>
  sockets: ReturnType<typeof fakeSockets>
  timers: ReturnType<typeof manualTimers>
  session: () => Session
}

export interface BootOptions extends RenderUiOptions {
  language?: string
  wrapFetch?: (inner: typeof fetch) => typeof fetch
  host?: Partial<UiHost>
  deps?: Partial<AppDeps>
}

export function bootApp(setup: (fake: ReturnType<typeof fakeApi>) => void, options: BootOptions = {}): Booted {
  setUiLocale('en')
  const fake = fakeApi('/')
  setup(fake)
  const sockets = fakeSockets()
  const timers = manualTimers()
  let session: Session | undefined
  const deps: AppDeps = {
    fetch: options.wrapFetch?.(fake.fetch) ?? fake.fetch,
    factory: sockets.factory,
    schedule: timers.schedule,
    language: options.language ?? 'en-US',
    onSession: (made) => {
      session = made
    },
    ...options.deps,
  }
  const view = renderUi(
    <ScherffApp host={options.host === undefined ? hubHost() : fakeHost({ hub: { origin: ORIGIN, auth: 'cookie' }, ...options.host })} deps={deps} />,
    {
      ...(options.width === undefined ? {} : { width: options.width }),
      ...(options.fontScale === undefined ? {} : { fontScale: options.fontScale }),
    },
  )
  return {
    view,
    fake,
    sockets,
    timers,
    session: () => {
      if (session === undefined) throw new Error('no session yet')
      return session
    },
  }
}

export function sessionWrap(
  ui: React.ReactElement,
  options: {
    schedule?: ReturnType<typeof manualTimers>['schedule']
    setup?: (fake: ReturnType<typeof fakeApi>) => void
    boot?: Parameters<typeof bootPayload>[0]
    toast?: Session['toast']
    away?: () => boolean
    host?: Partial<UiHost>
    storage?: Session['storage']
    wrapFetch?: (inner: typeof fetch) => typeof fetch
  } = {},
) {
  const fake = fakeApi('/')
  options.setup?.(fake)
  const state = createState()
  applyBoot(state, bootPayload(options.boot))
  const api = createApiClient({ fetch: options.wrapFetch?.(fake.fetch) ?? fake.fetch, base: `${ORIGIN}/` })
  const host = options.host === undefined ? hubHost() : fakeHost({ hub: { origin: ORIGIN, auth: 'cookie' }, ...options.host })
  const timers = manualTimers()
  const schedule = options.schedule ?? timers.schedule
  const session: Session = {
    state,
    api,
    host,
    storage: options.storage,
    schedule,
    toast: options.toast ?? (() => undefined),
    leave: () => undefined,
    unauthorized: () => undefined,
    away: options.away ?? (() => false),
    phone: () => false,
    terminal: createTerminalControl(),
    navigate: () => undefined,
    ...chatDeps(state, api, options.toast),
  }
  const element = (
    <HostContext.Provider value={host}>
      <ToastProvider schedule={schedule}>
        <SessionContext.Provider value={session}>{ui}</SessionContext.Provider>
      </ToastProvider>
    </HostContext.Provider>
  )
  return { element, session, fake, timers, state }
}
