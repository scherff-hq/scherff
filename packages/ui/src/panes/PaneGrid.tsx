import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { fitPanes, leastSize, placePanes, withShare } from '@scherff/client'
import type { PaneTree } from '@scherff/client'
import { useLayout } from '../layout'
import { useAppState } from '../session'
import { Empty } from '../shell/Empty'
import { usePaneMemory } from './memory'
import { PaneDivider } from './PaneDivider'
import type { HeldShare } from './PaneDivider'
import { PaneFrame } from './PaneFrame'

const INSET = { edge: 12, list: 4 }
const SPLIT_INSET = `${String(INSET.edge)}px ${String(INSET.edge)}px ${String(INSET.edge)}px ${String(INSET.list)}px`

interface Size {
  width: number
  height: number
}

function useSize(ref: RefObject<HTMLDivElement | null>): Size | undefined {
  const [size, setSize] = useState<Size | undefined>(undefined)
  useEffect(() => {
    const node = ref.current
    if (node === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      if (node.clientWidth > 0) setSize({ width: node.clientWidth - INSET.edge - INSET.list, height: node.clientHeight - 2 * INSET.edge })
    })
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [ref])
  return size
}

function fits(tree: PaneTree, size: Size | undefined): boolean {
  return size === undefined || (leastSize(tree, 'row') <= size.width && leastSize(tree, 'column') <= size.height)
}

export function PaneGrid(): React.JSX.Element {
  usePaneMemory()
  const wide = useLayout().mode === 'wide'
  const current = useAppState((state) => state.current)
  const panes = useAppState((state) => state.panes)
  const outer = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const size = useSize(outer)
  const [held, setHeld] = useState<HeldShare | undefined>(undefined)
  const split = wide && panes !== undefined && fits(panes, size)
  const kept = split ? panes : current
  if (kept === undefined)
    return (
      <div ref={outer} style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <Empty />
      </div>
    )
  const shares = held === undefined ? kept : withShare(kept, held.path, held.share)
  const placed = placePanes(size === undefined ? shares : fitPanes(shares, size.width, size.height))
  return (
    <div ref={outer} style={{ position: 'relative', flex: 1, minHeight: 0 }}>
      <div ref={grid} data-testid="pane-grid" style={{ position: 'absolute', inset: split ? SPLIT_INSET : 0 }}>
        {placed.panes
          .toSorted((a, b) => (a.id < b.id ? -1 : 1))
          .map(({ id, rect }) => (
            <PaneFrame key={id} id={id} rect={split ? rect : undefined} />
          ))}
        {placed.splits.map((item) => (
          <PaneDivider key={item.path.join('-')} placed={item} grid={grid} onHold={setHeld} />
        ))}
      </div>
    </div>
  )
}
