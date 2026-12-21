import { Fragment, useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  createApiClient,
  createHistory,
  createOutbox,
  createOutboxStore,
  createState,
  loadDrafts,
  outboxRetry,
  resetHistory,
  setUiLocale,
  subscribe,
  ui,
} from '@scherff/client'
import type { ApiClient, History, Outbox, Shown, SocketFactory, SocketHandle, State } from '@scherff/client'
import type { Locale } from '@scherff/sdk/browser'
import type { UiHost } from '../host'
import { ControlProvider } from '../control/context'
import { SessionSheet } from '../control/SessionSheet'
import { Santral } from '../control/Santral'
import { Inbox } from '../notifications/Inbox'
import { createTerminalControl } from '../terminal/control'
import { ChatScreen, ListScreen, TerminalSlot } from '../screens'
import { SessionContext, timeoutSchedule, useAppState, useSession } from '../session'
import type { AppDeps, Session } from '../session'
import { tokens } from '../theme/tokens'
import { Pattern } from '../ui/Pattern'
import { Txt } from '../ui/Txt'
import { isAway } from './away'
import { Login } from '../auth/Login'
import { loadMirror, needsMirror, webStorage } from './storage'
import type { Mirror } from './storage'
import { openConnection } from './connection'
import type { Phase } from './connection'
import { watchActive } from './lifecycle'
import { startPresence } from './presence-loop'
import { idleSeconds, watchPresence } from './presence'
import { isPhone, navigateTo } from './phone'
import { uploadForm } from './form'
import { SharePicker } from '../write/SharePicker'
import { Shell } from './Shell'
import { ListSkeleton, SearchSkeleton } from './Skeleton'
import { useToast } from './Toast'

export function systemLocale(language: string | undefined): Locale {
  const found = language ?? (typeof navigator === 'undefined' ? undefined : navigator.language) ?? Intl.DateTimeFormat().resolvedOptions().locale
  return found.toLowerCase().startsWith('tr') ? 'tr' : 'en'
}

function socketOrigin(origin: string): string {
  return origin.replace(/^http/, 'ws')
}

function defaultFactory(): SocketFactory {
  return (url, handlers): SocketHandle => {
    const socket = new WebSocket(url)
    socket.addEventListener('open', () => {
      handlers.open()
    })
    socket.addEventListener('message', (event) => {
      if (typeof event.data === 'string') handlers.message(event.data)
    })
    socket.addEventListener('close', (event) => {
      handlers.close(event.code)
    })
    return socket
  }
}

interface Connection {
  stop(): void
}

interface Made {
  session: Session
  attach: (connection: Connection) => void
}

function apiOf(host: UiHost, deps: AppDeps, onUnauthorized: () => void): ApiClient {
  const bearer = host.hub.auth === 'cookie' ? undefined : host.hub.auth.bearer
  return createApiClient({
    fetch: deps.fetch ?? fetch.bind(globalThis),
    base: `${host.hub.origin}/`,
    onUnauthorized,
    ...(uploadForm === undefined ? {} : { form: uploadForm }),
    ...(host.audioForm === undefined ? {} : { audioForm: host.audioForm }),
    ...(bearer === undefined ? {} : { headers: () => ({ authorization: `Bearer ${bearer}` }) }),
  })
}

function outboxDeps(
  state: ReturnType<typeof createState>,
  api: Session['api'],
  toast: (text: Shown) => void,
  watchers: Set<() => void>,
  storage: Mirror | undefined,
  deps: AppDeps,
): Parameters<typeof createOutbox>[0] {
  return {
    state,
    api,
    toast,
    now: Date.now,
    changed: () => {
      for (const listener of [...watchers]) listener()
    },
    ...(storage === undefined ? {} : { store: createOutboxStore(storage) }),
    retry: outboxRetry(deps.schedule ?? timeoutSchedule),
  }
}

function unauthorizedOf(host: UiHost, hasLeft: () => boolean, leave: () => void): () => void {
  return () => {
    if (hasLeft()) return
    host.onUnauthorized?.()
    leave()
  }
}

function reconcileOnChange(state: State, history: History, outbox: Outbox): void {
  let epoch = state.epoch
  subscribe(state, () => {
    if (state.epoch !== epoch) {
      epoch = state.epoch
      resetHistory(history)
    }
    outbox.reconcile()
  })
}

function makeSession(host: UiHost, deps: AppDeps, toast: (text: string) => void, setPhase: (phase: Phase) => void, storage: Mirror | undefined): Made {
  setUiLocale(systemLocale(deps.language))
  let left = false
  let connection: Connection | undefined
  const leave = (): void => {
    if (left) return
    left = true
    connection?.stop()
    setPhase('login')
  }
  const state = createState()
  loadDrafts(state, storage)
  const unauthorized = unauthorizedOf(host, () => left, leave)
  const api = apiOf(host, deps, unauthorized)
  const history = createHistory()
  const watchers = new Set<() => void>()
  const show = (text: Shown): void => {
    toast(text)
  }
  const outbox = createOutbox(outboxDeps(state, api, show, watchers, storage, deps))
  reconcileOnChange(state, history, outbox)
  const session: Session = {
    terminal: createTerminalControl(),
    state,
    api,
    host,
    storage,
    schedule: deps.schedule ?? timeoutSchedule,
    toast: show,
    leave,
    unauthorized,
    away: isAway,
    phone: isPhone,
    navigate: navigateTo,
    history,
    outbox,
    watchOutbox: (listener) => {
      watchers.add(listener)
      return () => {
        watchers.delete(listener)
      }
    },
  }
  return {
    session,
    attach: (next) => {
      connection = next
    },
  }
}

function useBootRun({ session, attach }: Made, deps: AppDeps, setPhase: (phase: Phase) => void): void {
  const { host } = session
  useEffect(() => {
    deps.onSession?.(session)
    const connection = openConnection({
      session,
      factory: host.socketFactory ?? deps.factory ?? defaultFactory(),
      socketBase: socketOrigin(host.hub.origin),
      setPhase,
      ...(deps.retryBoot === undefined ? {} : { retry: deps.retryBoot }),
    })
    attach(connection)
    const clientId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
    const stopPresence = startPresence({
      report: (visible, idle) => session.api.presence(visible, clientId, idle),
      away: session.away,
      idle: idleSeconds,
      watch: watchPresence,
      schedule: timeoutSchedule,
    })
    const stopWatching = (deps.watchActive ?? watchActive)((active) => {
      if (active) connection.resume()
      else connection.pause()
    })
    return () => {
      stopPresence()
      stopWatching()
      connection.stop()
      session.outbox.close()
    }
  }, [session, attach, host, deps, setPhase])
}

export function Boot({ host, deps = {} }: { host: UiHost; deps?: AppDeps }): React.JSX.Element {
  const [stored, setStored] = useState<{ storage: Mirror | undefined } | undefined>(() => (needsMirror(host) ? undefined : { storage: webStorage() }))
  useEffect(() => {
    if (stored !== undefined) return undefined
    let live = true
    void loadMirror(host).then((storage) => {
      if (live) setStored({ storage })
    })
    return () => {
      live = false
    }
  }, [host, stored])
  if (stored === undefined)
    return (
      <View style={styles.root} testID="boot" aria-busy>
        <Pattern />
      </View>
    )
  return <Booted host={host} deps={deps} storage={stored.storage} />
}

function Booted({ host, deps, storage }: { host: UiHost; deps: AppDeps; storage: Mirror | undefined }): React.JSX.Element {
  const toast = useToast()
  const [phase, setPhase] = useState<Phase>('booting')
  const made = useMemo(() => makeSession(host, deps, toast, setPhase, storage), [host, deps, toast, storage])
  const { session } = made
  useBootRun(made, deps, setPhase)
  return (
    <SessionContext.Provider value={session}>
      <View style={styles.root} testID="boot" aria-busy={phase === 'booting'}>
        <Pattern />
        <View style={styles.front}>
          <Phased phase={phase} />
        </View>
      </View>
    </SessionContext.Provider>
  )
}

function Phased({ phase }: { phase: Phase }): React.JSX.Element {
  if (phase === 'login') return <Login />
  if (phase === 'failed')
    return (
      <Txt role="alert" style={styles.failed} testID="load-failed">
        {ui('app.load_failed')}
      </Txt>
    )
  return <Ready booting={phase === 'booting'} />
}

function PoppedTerminal({ booting, sessionId, close }: { booting: boolean; sessionId: string; close: () => void }): React.JSX.Element {
  const { host } = useSession()
  const Terminal = host.TerminalView
  return (
    <View style={styles.popped} testID="popout">
      {booting ? null : <Terminal sessionId={sessionId} onExit={close} />}
    </View>
  )
}

function Ready({ booting }: { booting: boolean }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const { host } = useSession()
  if (host.popout !== undefined) return <PoppedTerminal booting={booting} sessionId={host.popout.sessionId} close={host.popout.close} />
  return (
    <ControlProvider>
      <View style={styles.split}>
        <View style={styles.main}>
          <Fragment key={locale}>
            <Shell list={booting ? <BootList /> : <ListScreen />} chat={booting ? null : <ChatScreen />} />
          </Fragment>
        </View>
        <TerminalSlot />
      </View>
      <Santral />
      <SessionSheet />
      <Inbox />
      {booting ? null : <SharePicker />}
    </ControlProvider>
  )
}

function BootList(): React.JSX.Element {
  return (
    <View style={styles.list} testID="boot-list">
      <View style={styles.head}>
        <SearchSkeleton />
      </View>
      <View style={styles.tree}>
        <ListSkeleton />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, position: 'relative', backgroundColor: tokens.color.bg },
  failed: { marginVertical: 16 },
  front: { flex: 1, position: 'relative' },
  split: { flex: 1, flexDirection: 'row' },
  main: { flex: 1, minWidth: 0, position: 'relative' },
  popped: { flex: 1, minHeight: 0, backgroundColor: '#000000' },
  list: { flex: 1, minHeight: 0 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingTop: 8, paddingHorizontal: 10, paddingBottom: 4 },
  tree: { flex: 1, paddingBottom: 20 },
})
