import { useContext, useEffect, useRef } from 'react'
import { ScreenEngineContext } from './engine'
import type { ScreenSlot } from './screen'

export function TerminalScreen({ onSlot, onResize }: { onSlot: (slot: ScreenSlot | undefined) => void; onResize: () => void }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const engine = useContext(ScreenEngineContext)
  useEffect(() => {
    onSlot({
      create: (size) => {
        if (screen.current === null) return Promise.reject(new Error('Missing terminal host'))
        return engine(screen.current)(size)
      },
      width: () => box.current?.clientWidth ?? 0,
      height: () => box.current?.clientHeight ?? 0,
      scrollEnd: () => {
        if (box.current !== null) box.current.scrollTop = box.current.scrollHeight
      },
    })
    return () => {
      onSlot(undefined)
    }
  }, [onSlot, engine])
  useEffect(() => {
    const target = box.current
    if (target === null || typeof ResizeObserver === 'undefined') return undefined
    let frame = 0
    const watcher = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(onResize)
    })
    watcher.observe(target)
    return () => {
      cancelAnimationFrame(frame)
      watcher.disconnect()
    }
  }, [onResize])
  return (
    <div ref={box} data-testid="term-box" style={boxStyle}>
      <div ref={screen} data-testid="term-screen" />
    </div>
  )
}

const boxStyle: React.CSSProperties = { flex: 1, minHeight: 0, overflow: 'auto', scrollbarGutter: 'stable', padding: 8, boxSizing: 'border-box' }
