import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pressable, Vibration } from 'react-native'
import type { RefObject } from 'react'
import type { GestureResponderEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import { useSession } from '../session'
import { createGesture } from './dragSession'
import type { SessionDeps, Slot, Viewport } from './dragSession'
import { perform } from './drop'
import type { Dragged, DropAction, Mark } from './drop'
import { draggedOf } from './dragTypes'
import type { DragInfo, DragProviderProps, GripProps, ScrollBinding, ScrollRef, ViewRef } from './dragTypes'
import { LONG_PRESS_MS } from './press'
import type { Point } from './press'

const HAPTIC_MS = 10
const REMEASURE_MS = 60

interface Native {
  info: DragInfo
  marks: Map<string, Mark>
  locked: boolean
  slots: Map<string, Slot>
  measurers: Set<() => void>
  scrollRef: { current: ScrollRef | null }
  contentRef: { current: ViewRef | null }
  scrollTopRef: { current: number }
  viewRef: { current: Viewport }
  setLocked: (locked: boolean) => void
  setHeld: (item: Dragged | undefined) => void
  setMark: (slot: Slot | undefined, mark: Mark | undefined) => void
  refresh: () => void
  props: DragProviderProps
}

const NativeContext = createContext<Native | undefined>(undefined)

const keyOf = (kind: string, id: string): string => `${kind}:${id}`

function useNative(): Native {
  const found = useContext(NativeContext)
  if (found === undefined) throw new Error('Drag needs a DragProvider')
  return found
}

export function useDrag(): DragInfo {
  return useNative().info
}

export function useDragScroll(): ScrollBinding {
  const { scrollRef, contentRef, scrollTopRef, viewRef, locked, refresh } = useNative()
  return {
    scrollRef,
    contentRef,
    props: {
      scrollEnabled: !locked,
      scrollEventThrottle: 16,
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        scrollTopRef.current = event.nativeEvent.contentOffset.y
        viewRef.current = { ...viewRef.current, scroll: scrollTopRef.current }
      },
      onLayout: () => {
        scrollRef.current?.measureInWindow((_x, y, _width, height) => {
          viewRef.current = { top: y, height, scroll: scrollTopRef.current }
        })
        refresh()
      },
    },
  }
}

export function DragProvider(props: DragProviderProps): React.JSX.Element {
  const [held, setHeld] = useState<Dragged | undefined>(undefined)
  const [marks, setMarks] = useState<Map<string, Mark>>(new Map())
  const [locked, setLocked] = useState(false)
  const [store] = useState(() => ({
    slots: new Map<string, Slot>(),
    measurers: new Set<() => void>(),
    scrollRef: { current: null as ScrollRef | null },
    contentRef: { current: null as ViewRef | null },
    scrollTopRef: { current: 0 },
    viewRef: { current: { top: 0, height: 0, scroll: 0 } },
  }))
  const setMark = useCallback((slot: Slot | undefined, mark: Mark | undefined) => {
    setMarks(slot === undefined || mark === undefined ? new Map() : new Map([[keyOf(slot.kind, slot.id), mark]]))
  }, [])
  const refresh = useCallback(() => {
    for (const measure of store.measurers) measure()
  }, [store])
  const value = useMemo<Native>(
    () => ({ info: { active: held !== undefined, held }, marks, locked, ...store, setLocked, setHeld, setMark, refresh, props }),
    [held, marks, locked, store, setMark, refresh, props],
  )
  return <NativeContext.Provider value={value}>{props.children}</NativeContext.Provider>
}

interface Latest {
  current: { onMenu: GripProps['onMenu']; native: Native }
}

function sessionDeps(latest: Latest, state: SessionDeps['state'], schedule: SessionDeps['schedule']): SessionDeps {
  const native = (): Native => latest.current.native
  return {
    state,
    schedule,
    slots: () => [...native().slots.values()],
    viewport: () => native().viewRef.current,
    scrollBy: (dy) => {
      const next = Math.max(0, native().scrollTopRef.current + dy)
      native().scrollTopRef.current = next
      native().viewRef.current = { ...native().viewRef.current, scroll: next }
      native().scrollRef.current?.scrollTo({ y: next, animated: false })
    },
    isClosed: (folderId) => native().props.isClosed(folderId),
    open: (folderId) => {
      native().props.open(folderId)
      schedule(() => {
        native().refresh()
      }, REMEASURE_MS)
    },
    haptic: () => {
      Vibration.vibrate(HAPTIC_MS)
    },
    lock: (locked) => {
      native().setLocked(locked)
    },
    mark: (slot, mark) => {
      native().setMark(slot, mark)
    },
    held: (next) => {
      if (next !== undefined) native().refresh()
      native().setHeld(next)
    },
    menu: (_item, at) => {
      latest.current.onMenu?.(at)
    },
    drop: (action: DropAction) => {
      void perform(native().props.deps, action)
    },
  }
}

function useSlot(item: GripProps['item'], native: Native, latest: Latest): { box: RefObject<ViewRef | null>; measure: () => void; key: string } {
  const box = useRef<ViewRef>(null)
  const key = keyOf(item.kind, item.id)
  const measure = useCallback(() => {
    const content = latest.current.native.contentRef.current
    if (box.current === null || content === null) return
    box.current.measureLayout(content, (_x, y, _width, height) => {
      latest.current.native.slots.set(key, { kind: item.kind, id: item.id, top: y, height })
    })
  }, [key, item.kind, item.id, latest])
  useEffect(() => {
    native.measurers.add(measure)
    return () => {
      native.measurers.delete(measure)
      native.slots.delete(key)
    }
  }, [native, measure, key])
  return { box, measure, key }
}

const pointOf = (event: GestureResponderEvent): Point => ({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY })

export function Grip({ item, testID, onTap, onMenu, onWarm, children }: GripProps): React.JSX.Element {
  const native = useNative()
  const { state, schedule } = useSession()
  const latest = useRef({ onMenu, native })
  useLayoutEffect(() => {
    latest.current = { onMenu, native }
  }, [onMenu, native])
  const { box, measure, key } = useSlot(item, native, latest)
  const self = draggedOf(item)
  const gestureRef = useRef<ReturnType<typeof createGesture> | undefined>(undefined)
  useEffect(() => {
    const dragged = draggedOf({ kind: item.kind, id: item.id })
    gestureRef.current = dragged === undefined ? undefined : createGesture(sessionDeps(latest, state, schedule), dragged)
  }, [item.kind, item.id, state, schedule])
  const dragging = self !== undefined && native.info.held?.type === self.type && native.info.held.id === self.id
  const mark = dragging ? 'dragging' : native.marks.get(key)
  return (
    <Pressable
      ref={box}
      testID={testID}
      collapsable={false}
      delayLongPress={LONG_PRESS_MS}
      onLayout={measure}
      onLongPress={() => {
        gestureRef.current?.input({ type: 'hold' })
      }}
      onPress={() => {
        onTap?.(false)
      }}
      onPressIn={onWarm}
      onTouchCancel={() => {
        gestureRef.current?.input({ type: 'cancel' })
      }}
      onTouchEnd={() => {
        gestureRef.current?.input({ type: 'up' })
      }}
      onTouchMove={(event) => {
        gestureRef.current?.input({ type: 'move', at: pointOf(event) })
      }}
      onTouchStart={(event) => {
        gestureRef.current?.input({ type: 'down', at: pointOf(event) })
      }}
    >
      {children({ hover: false, hoverable: false, mark })}
    </Pressable>
  )
}
