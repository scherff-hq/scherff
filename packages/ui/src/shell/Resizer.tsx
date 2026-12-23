import { useEffect, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { ui } from '@scherff/client'
import type { PaneAxis } from '@scherff/client'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { useLayout } from '../layout'
import type { Sidebar } from './sidebar'

const PRIMARY = 0
const HANDLE_OPACITY = 0.6

function Handle({ visible, axis }: { visible: boolean; axis: PaneAxis }): React.JSX.Element {
  const transition = motion.transitions.resizerHandle[0]
  return (
    <div
      style={{
        position: 'absolute',
        ...(axis === 'row' ? { top: 0, bottom: 0, left: 3, width: 2 } : { left: 0, right: 0, top: 3, height: 2 }),
        background: tokens.color.accent,
        opacity: visible ? HANDLE_OPACITY : 0,
        transition: `opacity ${String(transition?.duration ?? 0)}ms ${transition?.easing ?? 'ease'}`,
      }}
    />
  )
}

export interface SeparatorProps {
  testID: string
  title: string
  axis?: PaneAxis
  place: CSSProperties
  resizing: boolean
  onBegin: (bar: HTMLDivElement) => void
  onMove: (clientX: number, clientY: number) => void
  onEnd: () => void
  onReset: () => void
}

export function Separator({ testID, title, axis = 'row', place, resizing, onBegin, onMove, onEnd, onReset }: SeparatorProps): React.JSX.Element {
  const [hover, setHover] = useState(false)
  useEffect(() => {
    if (!resizing) return undefined
    const names = axis === 'row' ? ['resizing'] : ['resizing', 'resizing-rows']
    document.body.classList.add(...names)
    return () => {
      document.body.classList.remove(...names)
    }
  }, [resizing, axis])
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== PRIMARY) return
    event.preventDefault()
    const bar = event.currentTarget
    try {
      bar.setPointerCapture(event.pointerId)
    } catch {
      onBegin(bar)
      return
    }
    onBegin(bar)
  }
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    if (resizing) onMove(event.clientX, event.clientY)
  }
  const up = (): void => {
    if (resizing) onEnd()
  }
  return (
    <div
      aria-orientation={axis === 'row' ? 'vertical' : 'horizontal'}
      data-testid={testID}
      onDoubleClick={onReset}
      onPointerCancel={up}
      onPointerDown={down}
      onPointerEnter={() => {
        setHover(true)
      }}
      onPointerLeave={() => {
        setHover(false)
      }}
      onPointerMove={move}
      onPointerUp={up}
      role="separator"
      style={{
        position: 'absolute',
        touchAction: 'none',
        ...(axis === 'row' ? { width: 8, cursor: 'col-resize' } : { height: 8, cursor: 'row-resize' }),
        ...place,
      }}
      title={title}
    >
      <Handle axis={axis} visible={hover || resizing} />
    </div>
  )
}

export function Resizer({ sidebar }: { sidebar: Sidebar }): React.JSX.Element {
  const { width } = useLayout()
  return (
    <Separator
      testID="resizer"
      title={ui('list.resize')}
      place={{ top: 0, right: -4, height: '100%', zIndex: 5 }}
      resizing={sidebar.resizing}
      onBegin={(bar) => {
        sidebar.begin(bar.parentElement?.getBoundingClientRect().left ?? 0)
      }}
      onMove={(clientX) => {
        sidebar.move(clientX, width)
      }}
      onEnd={sidebar.end}
      onReset={sidebar.reset}
    />
  )
}
