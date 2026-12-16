import { useEffect, useState } from 'react'
import type { PointerEvent } from 'react'
import { ui } from '@scherff/client'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { useLayout } from '../layout'
import type { Sidebar } from './sidebar'

const PRIMARY = 0
const HANDLE_OPACITY = 0.6

function Handle({ visible }: { visible: boolean }): React.JSX.Element {
  const transition = motion.transitions.resizerHandle[0]
  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 3,
        width: 2,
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
  side: 'left' | 'right'
  resizing: boolean
  onBegin: (bar: HTMLDivElement) => void
  onMove: (clientX: number) => void
  onEnd: () => void
  onReset: () => void
}

export function Separator({ testID, title, side, resizing, onBegin, onMove, onEnd, onReset }: SeparatorProps): React.JSX.Element {
  const [hover, setHover] = useState(false)
  useEffect(() => {
    if (!resizing) return undefined
    document.body.classList.add('resizing')
    return () => {
      document.body.classList.remove('resizing')
    }
  }, [resizing])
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
    if (resizing) onMove(event.clientX)
  }
  const up = (): void => {
    if (resizing) onEnd()
  }
  return (
    <div
      aria-orientation="vertical"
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
      style={{ position: 'absolute', top: 0, [side]: -4, width: 8, height: '100%', cursor: 'col-resize', zIndex: 5, touchAction: 'none' }}
      title={title}
    >
      <Handle visible={hover || resizing} />
    </div>
  )
}

export function Resizer({ sidebar }: { sidebar: Sidebar }): React.JSX.Element {
  const { width } = useLayout()
  return (
    <Separator
      testID="resizer"
      title={ui('list.resize')}
      side="right"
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
