import { sendReadMark, unmarkedNewest } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { FlatList } from 'react-native'
import { useSession } from '../session'
import type { Session } from '../session'
import type { Row } from './rows'
import { createPin } from './day-pin'
import type { Pin } from './day-pin'
import { GLIDE_MS } from './constants'
import { useForeground } from './Foreground'
import { createFrames } from './frames'
import { useViewport } from './Viewport'
import type { Spot } from './Viewport'

const SETTLE_LIMIT_MS = 1500
const RETRY_MS = 32

const spots = new WeakMap<Session, Map<string, Spot>>()

function spotsOf(session: Session): Map<string, Spot> {
  const found = spots.get(session) ?? new Map<string, Spot>()
  spots.set(session, found)
  return found
}

interface FollowInput {
  loaded: boolean
  messages: Message[]
  nearRef: RefObject<boolean>
  glidingRef: RefObject<number>
  knownRef: RefObject<string | undefined>
  toBottom: () => void
  markRead: () => void
  setDown: (update: (count: number) => number) => void
}

function useFollow({ loaded, messages, nearRef, glidingRef, knownRef, toBottom, markRead, setDown }: FollowInput): void {
  useEffect(() => {
    if (!loaded) return
    const newest = messages.at(-1)?.id
    const before = knownRef.current
    knownRef.current = newest
    if (before !== undefined && newest !== undefined) {
      const fresh = messages.filter((message) => message.id > before)
      if (fresh.length > 0 && (nearRef.current || Date.now() < glidingRef.current || fresh.some((message) => message.author.kind === 'user'))) {
        setDown(() => 0)
        toBottom()
      } else setDown((count) => count + fresh.filter((message) => message.author.kind !== 'user').length)
    }
    markRead()
  }, [loaded, messages, nearRef, glidingRef, knownRef, toBottom, markRead, setDown])
}

type Target = Spot | 'top' | undefined

interface RestoreInput {
  loaded: boolean
  rows: Row[]
  targetRef: RefObject<Target>
  reset: () => void
  offsetRef: RefObject<number>
  land: (index: number, viewPosition: number, viewOffset: number) => void
  settle: () => void
  touchedRef: RefObject<boolean>
}

function useRestore({ loaded, rows, targetRef, reset, offsetRef, land, settle, touchedRef }: RestoreInput): void {
  useEffect(() => {
    const wanted = targetRef.current
    if (!loaded || wanted === undefined || rows.length === 0) return
    targetRef.current = undefined
    touchedRef.current = false
    if (wanted === 'top') {
      offsetRef.current = 0
      land(rows.length - 1, 1, 0)
      return
    }
    const at = rows.findIndex((row) => row.kind === 'message' && row.message.id === wanted.id)
    if (at < 0) {
      reset()
      settle()
      return
    }
    offsetRef.current = -wanted.offset
    land(at, 1, -wanted.offset)
  }, [loaded, rows, targetRef, reset, offsetRef, land, settle, touchedRef])
}

function useOwnSend(pendingKeys: number[], setDown: (count: number) => void, toBottom: () => void): void {
  const seen = useRef(new Set<number>())
  useEffect(() => {
    const fresh = pendingKeys.filter((key) => !seen.current.has(key))
    for (const key of pendingKeys) seen.current.add(key)
    if (fresh.length > 0) {
      setDown(0)
      toBottom()
    }
  }, [pendingKeys, setDown, toBottom])
}

function useReadMark(id: string, nearRef: RefObject<boolean>): () => void {
  const { state, history, api, away } = useSession()
  return useCallback(() => {
    if (!history.loaded.has(id) || away() || !nearRef.current) return
    const newest = unmarkedNewest(history, state, id)
    if (newest !== undefined) void sendReadMark(history, state, api, id, newest)
  }, [history, state, api, away, id, nearRef])
}

function hasFailed(failedRef: RefObject<boolean>): boolean {
  return failedRef.current
}

function useLanding(listRef: RefObject<FlatList<Row> | null>, setSettled: (settled: boolean) => void) {
  const failedRef = useRef(false)
  const land = useCallback(
    (index: number, viewPosition: number, viewOffset: number) => {
      failedRef.current = false
      listRef.current?.scrollToIndex({ index, viewPosition, viewOffset, animated: false })
      if (!hasFailed(failedRef)) setSettled(true)
    },
    [listRef, setSettled],
  )
  return { failedRef, land }
}

interface RetryInput {
  listRef: RefObject<FlatList<Row> | null>
  rowsRef: RefObject<Row[]>
  viewOffsetRef: RefObject<number>
  failedRef: RefObject<boolean>
  touchedRef: RefObject<boolean>
  land: (index: number, viewPosition: number, viewOffset: number) => void
  settle: () => void
}

function useIndexRetry({ listRef, rowsRef, viewOffsetRef, failedRef, touchedRef, land, settle }: RetryInput) {
  return useCallback(
    (info: { index: number; averageItemLength: number }) => {
      if (touchedRef.current) {
        settle()
        return
      }
      failedRef.current = true
      listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false })
      setTimeout(() => {
        if (touchedRef.current) {
          settle()
          return
        }
        const index = Math.min(info.index, rowsRef.current.length - 1)
        land(index, 1, viewOffsetRef.current)
      }, RETRY_MS)
    },
    [listRef, rowsRef, viewOffsetRef, failedRef, touchedRef, land, settle],
  )
}

interface ResyncInput {
  epoch: number
  control: boolean
  spotRef: RefObject<Spot | undefined>
  targetRef: RefObject<Target>
  knownRef: RefObject<string | undefined>
}

function useResync({ epoch, control, spotRef, targetRef, knownRef }: ResyncInput): void {
  const last = useRef(epoch)
  useEffect(() => {
    if (last.current === epoch) return
    last.current = epoch
    targetRef.current = control ? 'top' : spotRef.current
    knownRef.current = undefined
  }, [epoch, spotRef, control, targetRef, knownRef])
}

function useKeepSpot(id: string, spotRef: RefObject<Spot | undefined>): void {
  const session = useSession()
  useEffect(
    () => () => {
      const spots = spotsOf(session)
      if (spotRef.current === undefined) spots.delete(id)
      else spots.set(id, spotRef.current)
    },
    [session, id, spotRef],
  )
}

function useToBottom(listRef: RefObject<FlatList<Row> | null>, glidingRef: RefObject<number>): () => void {
  return useCallback(() => {
    glidingRef.current = Date.now() + GLIDE_MS
    listRef.current?.scrollToOffset({ offset: 0, animated: true })
  }, [listRef, glidingRef])
}

function useListActions(
  listRef: RefObject<FlatList<Row> | null>,
  rowsRef: RefObject<Row[]>,
  { setDown, toBottom, markRead }: { setDown: (count: number) => void; toBottom: () => void; markRead: () => void },
) {
  const jump = useCallback(
    (target: string) => {
      const at = rowsRef.current.findIndex((row) => row.kind === 'message' && row.message.id === target)
      if (at >= 0) listRef.current?.scrollToIndex({ index: at, viewPosition: 0.5, animated: true })
    },
    [listRef, rowsRef],
  )
  const goDown = useCallback(() => {
    setDown(0)
    toBottom()
    markRead()
  }, [setDown, toBottom, markRead])
  return { goDown, jump }
}

function useSettling(listRef: RefObject<FlatList<Row> | null>, initial: boolean) {
  const [settled, setSettled] = useState(initial)
  const settle = useCallback(() => {
    setSettled(true)
  }, [])
  const { failedRef, land } = useLanding(listRef, setSettled)
  useEffect(() => {
    const timer = setTimeout(settle, SETTLE_LIMIT_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [settle])
  return { settled, settle, failedRef, land }
}

function useTouched(pin: Pin) {
  const touchedRef = useRef(false)
  const onUser = useCallback(() => {
    touchedRef.current = true
    pin.touch()
  }, [pin])
  useEffect(
    () => () => {
      pin.stop()
    },
    [pin],
  )
  return { touchedRef, onUser, drag: { onScrollBeginDrag: onUser, onTouchMove: onUser, onMomentumScrollBegin: pin.hold, onMomentumScrollEnd: pin.release } }
}

interface ScrollInput {
  id: string
  loaded: boolean
  epoch: number
  rows: Row[]
  messages: Message[]
  pendingKeys: number[]
  retryOlder: () => void
}

export function useChatScroll({ id, loaded, epoch, rows, messages, pendingKeys, retryOlder }: ScrollInput) {
  const session = useSession()
  const listRef = useRef<FlatList<Row>>(null)
  const control = session.state.conversations.get(id)?.kind === 'control'
  const [initialTarget] = useState<Target>(() => (control ? 'top' : spotsOf(session).get(id)))
  const targetRef = useRef<Target>(initialTarget)
  const viewOffsetRef = useRef(0)
  const knownRef = useRef<string | undefined>(undefined)
  const rowsRef = useRef(rows)
  useLayoutEffect(() => {
    rowsRef.current = rows
  }, [rows])
  const [frames] = useState(createFrames)
  const [pin] = useState(createPin)
  const onNearRef = useRef<() => void>(() => undefined)
  const glidingRef = useRef(0)
  const { touchedRef, onUser, drag } = useTouched(pin)
  const viewport = useViewport({
    listRef,
    glidingRef,
    onNear: () => {
      onNearRef.current()
    },
    startNear: initialTarget === undefined,
    rowsRef,
    frames,
    pin,
    retryOlder,
    onUser,
  })
  const { nearRef, spotRef } = viewport
  const { settled, settle, failedRef, land } = useSettling(listRef, initialTarget === undefined)
  const [down, setDown] = useState(0)
  const markRead = useReadMark(id, nearRef)
  const toBottom = useToBottom(listRef, glidingRef)
  useEffect(() => {
    onNearRef.current = () => {
      setDown(0)
      markRead()
    }
  }, [markRead])
  useResync({ epoch, control, spotRef, targetRef, knownRef })
  useFollow({ loaded, messages, nearRef, glidingRef, knownRef, toBottom, markRead, setDown })
  useForeground(markRead)
  useRestore({ loaded, rows, targetRef, reset: viewport.reset, offsetRef: viewOffsetRef, land, settle, touchedRef })
  useOwnSend(pendingKeys, setDown, toBottom)
  useKeepSpot(id, spotRef)
  const list = {
    listRef,
    frames,
    pin,
    onScroll: viewport.onScroll,
    onLayout: viewport.onLayout,
    onContentSize: viewport.onContentSize,
    onViewable: viewport.onViewable,
    onScrollToIndexFailed: useIndexRetry({ listRef, rowsRef, viewOffsetRef, failedRef, touchedRef, land, settle }),
    drag,
  }
  return { list, down, away: viewport.away, ...useListActions(listRef, rowsRef, { setDown, toBottom, markRead }), settled }
}
