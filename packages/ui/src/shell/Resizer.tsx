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

export function Resizer({ sidebar }: { sidebar: Sidebar }): React.JSX.Element {
  const { width } = useLayout()
  const [hover, setHover] = useState(false)
  const { resizing } = sidebar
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
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      sidebar.begin(0)
    }
    sidebar.begin(event.currentTarget.parentElement?.getBoundingClientRect().left ?? 0)
  }
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    if (resizing) sidebar.move(event.clientX, width)
  }
  const up = (): void => {
    if (resizing) sidebar.end()
  }
  return (
    <div
      aria-orientation="vertical"
      data-testid="resizer"
      onDoubleClick={() => {
        sidebar.reset()
      }}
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
      style={{ position: 'absolute', top: 0, right: -4, width: 8, height: '100%', cursor: 'col-resize', zIndex: 5, touchAction: 'none' }}
      title={ui('list.resize')}
    >
      <Handle visible={hover || resizing} />
    </div>
  )
}
