import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { FlatList } from 'react-native'
import { SPLIT_PANE } from '../panes/context'
import { keptOffset } from './shifted'

interface Scrollable {
  getScrollableNode?: () => unknown
}

function paneSize(node: HTMLElement): string | undefined {
  const pane = node.closest(`[${SPLIT_PANE}]`)
  return pane === null ? undefined : `${String(pane.clientWidth)}x${String(pane.clientHeight)}`
}

export function useShiftNow(
  listRef: RefObject<FlatList<unknown> | null>,
  metricsRef: RefObject<{ offset: number; viewport: number; content: number }>,
  quietUntilRef: RefObject<number>,
  quietMs: number,
): void {
  const watched = useRef<{ node: unknown; observer: ResizeObserver } | null>(null)
  useEffect(() => {
    const node = (listRef.current as unknown as Scrollable | null)?.getScrollableNode?.() as HTMLElement | undefined
    if (node === undefined || watched.current?.node === node || typeof ResizeObserver === 'undefined') return
    watched.current?.observer.disconnect()
    let pane = paneSize(node)
    const observer = new ResizeObserver(() => {
      const next = node.clientHeight
      const size = paneSize(node)
      const paneResized = size !== undefined && size !== pane
      pane = size
      const { viewport, offset } = metricsRef.current
      const kept = keptOffset({ before: viewport, next, scrollTop: node.scrollTop, offset, paneResized })
      if (kept === undefined) return
      if (kept !== node.scrollTop) {
        quietUntilRef.current = Date.now() + quietMs
        node.scrollTop = kept
      }
      metricsRef.current.viewport = next
      metricsRef.current.offset = kept
    })
    observer.observe(node)
    watched.current = { node, observer }
  })
  useEffect(
    () => () => {
      watched.current?.observer.disconnect()
      watched.current = null
    },
    [],
  )
}
