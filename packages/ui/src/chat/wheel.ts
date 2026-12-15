import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { FlatList } from 'react-native'
import { wheelStep } from './wheelStep'

interface Scrollable {
  getScrollableNode?: () => unknown
}

export function useInvertedWheel(listRef: RefObject<FlatList<unknown> | null>, onUser: () => void): void {
  const watched = useRef<{ node: HTMLElement; stop: () => void } | null>(null)
  useEffect(() => {
    const node = (listRef.current as unknown as Scrollable | null)?.getScrollableNode?.() as HTMLElement | undefined
    const outer = node?.parentElement
    if (node === undefined || outer === null || outer === undefined || watched.current?.node === node) return
    watched.current?.stop()
    const onWheel = (event: WheelEvent): void => {
      if (!node.contains(event.target as Node | null)) return
      const step = wheelStep({ deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, ctrlKey: event.ctrlKey, page: node.clientHeight })
      if (step === undefined) {
        if (!event.ctrlKey) event.stopImmediatePropagation()
        return
      }
      onUser()
      event.preventDefault()
      event.stopImmediatePropagation()
      node.scrollTop += step
    }
    outer.addEventListener('wheel', onWheel, { capture: true, passive: false })
    watched.current = {
      node,
      stop: () => {
        outer.removeEventListener('wheel', onWheel, { capture: true })
      },
    }
  })
  useEffect(
    () => () => {
      watched.current?.stop()
      watched.current = null
    },
    [],
  )
}
