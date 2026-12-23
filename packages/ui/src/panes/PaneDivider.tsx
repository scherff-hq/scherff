import { useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { clampShare, resizePanes, ui } from '@scherff/client'
import type { PanePath, PlacedSplit } from '@scherff/client'
import { useSession } from '../session'
import { Separator } from '../shell/Resizer'
import { PANE_GAP, percent } from './PaneFrame'

export interface HeldShare {
  path: PanePath
  share: number
}

function placeOf({ split, rect }: PlacedSplit): CSSProperties {
  const half = `${String(PANE_GAP / 2)}px`
  return split.axis === 'row'
    ? { left: `calc(${percent(rect.left + rect.width * split.share)} - ${half})`, top: percent(rect.top), height: percent(rect.height) }
    : { top: `calc(${percent(rect.top + rect.height * split.share)} - ${half})`, left: percent(rect.left), width: percent(rect.width) }
}

export interface PaneDividerProps {
  placed: PlacedSplit
  grid: RefObject<HTMLDivElement | null>
  onHold: (held: HeldShare | undefined) => void
}

export function PaneDivider({ placed, grid, onHold }: PaneDividerProps): React.JSX.Element {
  const { state } = useSession()
  const [resizing, setResizing] = useState(false)
  const last = useRef<HeldShare | undefined>(undefined)
  const { split, rect, path } = placed
  const row = split.axis === 'row'
  const move = (x: number, y: number): void => {
    const box = grid.current?.getBoundingClientRect()
    if (box === undefined) return
    const size = row ? box.width * rect.width : box.height * rect.height
    const from = row ? box.left + box.width * rect.left : box.top + box.height * rect.top
    if (size <= 0) return
    last.current = { path, share: clampShare(split, ((row ? x : y) - from) / size, size) }
    onHold(last.current)
  }
  return (
    <Separator
      testID={`pane-divider-${path.join('-') || 'root'}`}
      title={ui('pane.resize')}
      axis={split.axis}
      place={placeOf(placed)}
      resizing={resizing}
      onBegin={() => {
        last.current = undefined
        setResizing(true)
      }}
      onMove={move}
      onEnd={() => {
        setResizing(false)
        if (last.current !== undefined) resizePanes(state, last.current.path, last.current.share)
        onHold(undefined)
      }}
      onReset={() => {
        resizePanes(state, path, 0.5)
      }}
    />
  )
}
