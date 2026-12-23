import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import type { DragEvent, MouseEvent, TouchEvent } from 'react'
import { useSession } from '../session'
import { dropOf, edgeOf, hoverOf, perform } from './drop'
import type { ArrangeDeps } from '@scherff/client'
import type { Dragged, Mark, Target } from './drop'
import { draggedOf } from './dragTypes'
import type { DragInfo, DragProviderProps, GripProps, GripState, ScrollBinding } from './dragTypes'
import { LONG_PRESS_MS, moved } from './press'
import type { Point } from './press'
import { PANE_TYPE } from '../panes/spot'

interface Held {
  info: DragInfo
  begin: (item: Dragged) => void
  end: () => void
  ref: { current: Dragged | undefined }
}

const HeldContext = createContext<Held | undefined>(undefined)

export function useDrag(): DragInfo {
  const held = useContext(HeldContext)
  if (held === undefined) throw new Error('useDrag needs a DragProvider')
  return held.info
}

const NO_SCROLL: ScrollBinding = { props: {} }

export function useDragScroll(): ScrollBinding {
  return NO_SCROLL
}

export function DragProvider({ deps, children }: DragProviderProps): React.JSX.Element {
  const [item, setItem] = useState<Dragged | undefined>(undefined)
  const ref = useRef<Dragged | undefined>(undefined)
  const begin = useCallback((next: Dragged) => {
    ref.current = next
    setItem(next)
  }, [])
  const end = useCallback(() => {
    ref.current = undefined
    setItem(undefined)
  }, [])
  const value = useMemo<Held>(() => ({ info: { active: item !== undefined, held: item }, begin, end, ref }), [item, begin, end])
  const arrange = useMemo(() => deps, [deps])
  return (
    <HeldContext.Provider value={value}>
      <ArrangeContext.Provider value={arrange}>{children}</ArrangeContext.Provider>
    </HeldContext.Provider>
  )
}

const ArrangeContext = createContext<DragProviderProps['deps'] | undefined>(undefined)

const hoverCapable = (): boolean => typeof window.matchMedia !== 'function' || !window.matchMedia('(hover: none)').matches

function targetOf(item: GripProps['item'], held: Dragged, event: DragEvent<HTMLDivElement>): Target {
  if (item.kind === 'root') return { kind: 'root' }
  if (item.kind === 'conversation') return { kind: 'conversation', id: item.id }
  const rect = event.currentTarget.getBoundingClientRect()
  return { kind: 'folder', id: item.id, edge: edgeOf(held, event.clientY - rect.top, rect.height) }
}

interface HeldApi {
  held: Held
  deps: ArrangeDeps
}

function useDropHandlers(item: GripProps['item'], api: HeldApi, setOver: (mark: Mark | undefined) => void) {
  const { state } = useSession()
  const { held, deps } = api
  const self = draggedOf(item)
  const finish = (): void => {
    setOver(undefined)
    held.end()
  }
  const onDragStart = (event: DragEvent<HTMLDivElement>): void => {
    if (self === undefined) return
    const transfer = event.dataTransfer as DataTransfer | null | undefined
    transfer?.setData('text/plain', `${self.type}:${self.id}`)
    if (self.type === 'conversation') transfer?.setData(PANE_TYPE, self.id)
    if (transfer !== null && transfer !== undefined) transfer.effectAllowed = 'move'
    held.begin(self)
  }
  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    const current = held.ref.current
    if (current === undefined) return
    const next = hoverOf(state, current, targetOf(item, current, event))
    if (next === undefined) return
    event.preventDefault()
    setOver(next)
  }
  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    const current = held.ref.current
    finish()
    if (current === undefined) return
    const action = dropOf(state, current, targetOf(item, current, event))
    if (action !== undefined) void perform(deps, action)
  }
  return { finish, onDragStart, onDragOver, onDrop }
}

function useTouchPress(onMenu: GripProps['onMenu']) {
  const { schedule } = useSession()
  const press = useRef<{ start: Point; cancel: (() => void) | undefined; pressed: boolean }>({ start: { x: 0, y: 0 }, cancel: undefined, pressed: false })
  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    if (onMenu === undefined) return
    event.preventDefault()
    onMenu({ x: event.clientX, y: event.clientY })
  }
  const onTouchStart = (event: TouchEvent<HTMLDivElement>): void => {
    const touch = event.touches[0]
    if (touch === undefined || onMenu === undefined) return
    press.current.start = { x: touch.clientX, y: touch.clientY }
    press.current.cancel?.()
    press.current.cancel = schedule(() => {
      press.current.pressed = true
      onMenu(press.current.start)
    }, LONG_PRESS_MS)
  }
  const onTouchMove = (event: TouchEvent<HTMLDivElement>): void => {
    const touch = event.touches[0]
    if (touch !== undefined && moved(press.current.start, { x: touch.clientX, y: touch.clientY })) press.current.cancel?.()
  }
  const onTouchEnd = (): void => {
    press.current.cancel?.()
  }
  const swallow = (event: MouseEvent<HTMLDivElement>): void => {
    if (!press.current.pressed) return
    press.current.pressed = false
    event.stopPropagation()
    event.preventDefault()
  }
  return { onContextMenu, onTouchStart, onTouchMove, onTouchEnd, swallow }
}

export function Grip({ item, testID, title, onTap, onMenu, onWarm, children }: GripProps): React.JSX.Element {
  const held = useContext(HeldContext)
  const deps = useContext(ArrangeContext)
  const [over, setOver] = useState<Mark | undefined>(undefined)
  const [hover, setHover] = useState(false)
  if (held === undefined || deps === undefined) throw new Error('Grip needs a DragProvider')
  const drop = useDropHandlers(item, { held, deps }, setOver)
  const touch = useTouchPress(onMenu)
  const self = draggedOf(item)
  const dragging = self !== undefined && held.info.held?.type === self.type && held.info.held.id === self.id
  const mark: GripState['mark'] = dragging ? 'dragging' : over
  return (
    <div
      data-testid={testID}
      title={title}
      draggable={item.kind !== 'root'}
      role="button"
      tabIndex={0}
      onClick={(event) => {
        onTap?.(event.metaKey || event.ctrlKey)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onTap?.(event.metaKey || event.ctrlKey)
        }
      }}
      onClickCapture={touch.swallow}
      onContextMenu={touch.onContextMenu}
      onDragEnd={drop.finish}
      onDragLeave={() => {
        setOver(undefined)
      }}
      onDragOver={drop.onDragOver}
      onDragStart={drop.onDragStart}
      onDrop={drop.onDrop}
      onMouseDown={onWarm}
      onMouseEnter={() => {
        setHover(true)
        onWarm?.()
      }}
      onMouseLeave={() => {
        setHover(false)
      }}
      onTouchCancel={touch.onTouchEnd}
      onTouchEnd={touch.onTouchEnd}
      onTouchMove={touch.onTouchMove}
      onTouchStart={touch.onTouchStart}
      style={{ userSelect: 'none', WebkitUserSelect: 'none' }}
    >
      {children({ hover, hoverable: hoverCapable(), mark })}
    </div>
  )
}
