import type { Outbox, State } from '@scherff/client'
import { ApiFailure, deselect, fetchNewest, fetchOlder, mergeMessages, select, ui, visibleMessages, openPanes } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useSession } from '../session'
import type { Session } from '../session'
import { useStateVersion } from '../list/useVersion'
import { useNow } from '../shell/useNow'
import { buildRows } from './rows'
import type { Row } from './rows'

function useOutboxVersion(): number {
  const { watchOutbox } = useSession()
  const count = useRef(0)
  return useSyncExternalStore(
    (listener) =>
      watchOutbox(() => {
        count.current += 1
        listener()
      }),
    () => count.current,
  )
}

function useStable(list: Message[]): Message[] {
  const [kept, setKept] = useState(list)
  const same = kept.length === list.length && kept.every((message, at) => message === list[at])
  if (!same) setKept(list)
  return same ? kept : list
}

const settledKeys = new WeakMap<Outbox, Map<string, number>>()

function settledKeyOf(outbox: Outbox, messageId: string): number | undefined {
  const known = settledKeys.get(outbox) ?? new Map<string, number>()
  settledKeys.set(outbox, known)
  const key = known.get(messageId) ?? outbox.settledKey(messageId)
  if (key !== undefined) known.set(messageId, key)
  return key
}

export interface ChatData {
  loaded: boolean
  ready: boolean
  rows: Row[]
  messages: Message[]
  pendingKeys: number[]
  locale: State['locale']
  epoch: number
  loadingOlder: boolean
  loadOlder: () => void
  retryOlder: () => void
}

function useOlder(id: string) {
  const session = useSession()
  const { state, history, api } = session
  const [loadingOlder, setLoadingOlder] = useState(false)
  const busy = useRef(false)
  const failed = useRef(false)
  const loadOlder = useCallback(() => {
    const first = state.messages.get(id)?.[0]
    if (busy.current || !history.loaded.has(id) || history.exhausted.has(id) || first === undefined) return
    busy.current = true
    failed.current = false
    setLoadingOlder(true)
    fetchOlder(history, { state, api }, id, first.id)
      .then((older) => {
        mergeMessages(state, id, older)
      })
      .catch((error: unknown) => {
        if (!(error instanceof ApiFailure)) throw error
        failed.current = true
        session.toast(ui('app.load_failed'))
      })
      .finally(() => {
        busy.current = false
        setLoadingOlder(false)
      })
  }, [history, state, api, session, id])

  const retryOlder = useCallback(() => {
    if (failed.current) loadOlder()
  }, [loadOlder])
  return { loadingOlder, loadOlder, retryOlder }
}

interface Kept {
  id: string
  rows: Row[]
  messages: Message[]
}

function useKept(id: string, loaded: boolean, rows: Row[], messages: Message[]): Kept | undefined {
  const [held, setHeld] = useState<Kept | undefined>(undefined)
  if (loaded && (held?.id !== id || held.rows !== rows || held.messages !== messages)) setHeld({ id, rows, messages })
  return !loaded && held?.id === id ? held : undefined
}

export function useChatData(id: string, onFailed: () => void): ChatData {
  const session = useSession()
  const { state, history, api, outbox } = session
  useStateVersion()
  const outboxVersion = useOutboxVersion()
  const messages = useStable(visibleMessages(state, id))
  const { locale, epoch, link } = state
  const loaded = history.loaded.has(id)
  const pending = outbox.of(id)
  const signature = String(outboxVersion) + pending.map((item) => `${String(item.key)}:${item.status}`).join()

  useEffect(() => {
    if (state.current === undefined || !openPanes(state).includes(id)) select(state, id)
    return () => {
      deselect(state, id)
    }
  }, [state, id])

  useEffect(() => {
    if (history.loaded.has(id)) return undefined
    let live = true
    fetchNewest(history, { state, api }, id).catch((error: unknown) => {
      if (!(error instanceof ApiFailure)) throw error
      if (!live) return
      session.toast(ui('app.load_failed'))
      onFailed()
    })
    return () => {
      live = false
    }
  }, [history, state, api, session, id, epoch, link, onFailed])

  const { loadingOlder, loadOlder, retryOlder } = useOlder(id)
  const [opened, setOpened] = useState<string | undefined>(undefined)
  if (loaded && opened === undefined) setOpened(messages[messages.length - 1]?.id ?? '')

  const now = useNow()
  const settledKey = useCallback((messageId: string) => settledKeyOf(outbox, messageId), [outbox])
  const [stablePending, setStablePending] = useState({ signature, pending })
  if (stablePending.signature !== signature) setStablePending({ signature, pending })
  const rows = useMemo(
    () => buildRows(messages, stablePending.pending, locale, now, opened, settledKey).reverse(),
    [messages, stablePending, locale, now, opened, settledKey],
  )
  const kept = useKept(id, loaded, rows, messages)
  return {
    loaded,
    ready: loaded || kept !== undefined || messages.length > 0,
    rows: kept?.rows ?? rows,
    messages: kept?.messages ?? messages,
    pendingKeys: pending.map((item) => item.key),
    locale,
    epoch,
    loadingOlder,
    loadOlder,
    retryOlder,
  }
}

export function prefetch(session: Session, id: string): void {
  const { state, history, api } = session
  if (history.loaded.has(id) || history.fetching.has(id) || state.conversations.get(id)?.kind === 'control') return
  fetchNewest(history, { state, api }, id).catch((error: unknown) => {
    if (!(error instanceof ApiFailure)) throw error
  })
}
