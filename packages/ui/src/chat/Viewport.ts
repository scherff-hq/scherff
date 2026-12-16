import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { FlatList, FlatListProps, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import { BOTTOM_SLACK } from './constants'
import { pinnedDay } from './day-pin'
import type { Pin } from './day-pin'
import { topEdge } from './frames'
import type { Frames } from './frames'
import type { Row } from './rows'
import { useShiftNow } from './shift'
import { useInvertedWheel } from './wheel'

type Viewable = NonNullable<FlatListProps<Row>['onViewableItemsChanged']>
interface Token {
  index: number | null
  item: Row | null
}

export interface Spot {
  id: string
  offset: number
}

export interface ViewportInput {
  listRef: RefObject<FlatList<Row> | null>
  glidingRef: RefObject<number>
  onNear: () => void
  startNear: boolean
  rowsRef: RefObject<Row[]>
  frames: Frames
  pin: Pin
  retryOlder: () => void
  onUser: () => void
}

const END_MARGIN = 1.5
const SHIFT_QUIET_MS = 120

function topOf(tokens: Token[]): { row: Row | undefined; message: Row | undefined } {
  const sorted = tokens.filter((token) => token.item !== null).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  const row = sorted.at(-1)?.item ?? undefined
  const message = sorted.filter((token) => token.item?.kind === 'message').at(-1)?.item ?? undefined
  return { row, message }
}

type TopRef = RefObject<{ key: string | undefined; message: string | undefined }>

function useViewable(topRef: TopRef, refresh: () => void): Viewable {
  const handleRef = useRef<Viewable>(() => undefined)
  useLayoutEffect(() => {
    handleRef.current = ({ viewableItems }) => {
      const found = topOf(viewableItems as Token[])
      topRef.current = { key: found.row?.key, message: found.message?.kind === 'message' ? found.message.message.id : undefined }
      refresh()
    }
  }, [topRef, refresh])
  const [stable] = useState<Viewable>(() => (info: Parameters<Viewable>[0]) => {
    handleRef.current(info)
  })
  return stable
}

type MetricsRef = RefObject<{ offset: number; viewport: number; content: number }>

function useLayout(
  listRef: ViewportInput['listRef'],
  metricsRef: MetricsRef,
  quietUntilRef: RefObject<number>,
  nearRef: RefObject<boolean>,
  refresh: () => void,
) {
  return useCallback(
    (event: LayoutChangeEvent) => {
      const before = metricsRef.current.viewport
      const next = event.nativeEvent.layout.height
      metricsRef.current.viewport = next
      if (before > 0 && next !== before && !nearRef.current) {
        const kept = Math.max(0, metricsRef.current.offset + before - next)
        if (kept !== metricsRef.current.offset) quietUntilRef.current = Date.now() + SHIFT_QUIET_MS
        metricsRef.current.offset = kept
        listRef.current?.scrollToOffset({ offset: kept, animated: false })
      }
      refresh()
    },
    [refresh, listRef, metricsRef, quietUntilRef, nearRef],
  )
}

export function useViewport({ listRef, glidingRef, onNear, startNear, rowsRef, frames, pin, retryOlder, onUser }: ViewportInput) {
  const nearRef = useRef(startNear)
  const spotRef = useRef<Spot | undefined>(undefined)
  const [away, setAway] = useState(!startNear)
  const metricsRef = useRef({ offset: 0, viewport: 0, content: 0 })
  const quietUntilRef = useRef(0)
  const topRef = useRef<{ key: string | undefined; message: string | undefined }>({ key: undefined, message: undefined })
  const onNearRef = useRef(onNear)
  const retryRef = useRef(retryOlder)
  useLayoutEffect(() => {
    onNearRef.current = onNear
    retryRef.current = retryOlder
  }, [onNear, retryOlder])

  const reset = useCallback(() => {
    nearRef.current = true
    setAway(false)
    spotRef.current = undefined
    onNearRef.current()
  }, [])

  const refresh = useCallback(() => {
    const { offset, viewport, content } = metricsRef.current
    pin.set(pinnedDay(rowsRef.current, topRef.current.key, frames, viewport, offset))
    if (!nearRef.current && viewport > 0 && content > 0 && content - viewport < BOTTOM_SLACK) {
      reset()
      return
    }
    const topId = topRef.current.message
    const topRow = topId === undefined ? undefined : rowsRef.current.find((row) => row.kind === 'message' && row.message.id === topId)
    const frame = topRow === undefined ? undefined : frames.get(topRow.key)
    spotRef.current =
      nearRef.current || topRef.current.message === undefined
        ? undefined
        : { id: topRef.current.message, offset: frame === undefined ? 0 : topEdge(frame, viewport, offset) }
  }, [pin, rowsRef, frames, reset])

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent
      metricsRef.current = { offset: contentOffset.y, viewport: layoutMeasurement.height, content: contentSize.height }
      if (Date.now() < quietUntilRef.current) return
      nearRef.current = contentOffset.y < BOTTOM_SLACK || Date.now() < glidingRef.current
      setAway(!nearRef.current)
      refresh()
      if (nearRef.current) onNearRef.current()
      else if (contentSize.height - contentOffset.y - layoutMeasurement.height < layoutMeasurement.height * END_MARGIN) retryRef.current()
    },
    [refresh, glidingRef, metricsRef, quietUntilRef],
  )

  useInvertedWheel(listRef as RefObject<FlatList<unknown> | null>, onUser)
  useShiftNow(listRef as RefObject<FlatList<unknown> | null>, metricsRef, quietUntilRef, SHIFT_QUIET_MS)
  const onLayout = useLayout(listRef, metricsRef, quietUntilRef, nearRef, refresh)

  const onContentSize = useCallback(
    (_width: number, height: number) => {
      metricsRef.current.content = height
      refresh()
    },
    [refresh, metricsRef],
  )

  const onViewable = useViewable(topRef, refresh)

  return { nearRef, spotRef, away, reset, onScroll, onLayout, onContentSize, onViewable }
}
