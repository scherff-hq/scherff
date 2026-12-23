import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, DragEvent } from 'react'
import { PANES_MAX, closePane, dropPane, openPanes, select } from '@scherff/client'
import type { PaneRect, PaneSpot } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { WriteChat } from '../write/WriteChat'
import { PaneContext, SPLIT_PANE } from './context'
import { MOVE_TYPE, PANE_TYPE, spotAt } from './spot'

export const PANE_GAP = 8
const HALF_GAP = PANE_GAP / 2
const Chat = memo(WriteChat)

const HINTS: Record<PaneSpot, CSSProperties> = {
  left: { left: 0, top: 0, bottom: 0, width: '50%' },
  right: { right: 0, top: 0, bottom: 0, width: '50%' },
  top: { left: 0, right: 0, top: 0, height: '50%' },
  bottom: { left: 0, right: 0, bottom: 0, height: '50%' },
  center: { inset: 0 },
}

export function percent(share: number): string {
  return `${String(Math.round(share * 1e6) / 1e4)}%`
}

function frameOf(rect: PaneRect | undefined, active: boolean): CSSProperties {
  const base: CSSProperties = { position: 'absolute', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }
  if (rect === undefined) return { ...base, inset: 0 }
  return {
    ...base,
    left: `calc(${percent(rect.left)} + ${String(HALF_GAP)}px)`,
    top: `calc(${percent(rect.top)} + ${String(HALF_GAP)}px)`,
    width: `calc(${percent(rect.width)} - ${String(PANE_GAP)}px)`,
    height: `calc(${percent(rect.height)} - ${String(PANE_GAP)}px)`,
    overflow: 'hidden',
    borderRadius: 24,
    border: `2px solid ${active ? tokens.color.accent : tokens.color.hover}`,
    ...(active ? { zIndex: 1 } : {}),
  }
}

function useDropSpot(id: string) {
  const { state } = useSession()
  const [spot, setSpot] = useState<PaneSpot | undefined>(undefined)
  const spotOf = (event: DragEvent<HTMLDivElement>): PaneSpot => {
    const full = openPanes(state).length >= PANES_MAX && !event.dataTransfer.types.includes(MOVE_TYPE)
    return spotAt(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY, full)
  }
  const carries = (event: DragEvent<HTMLDivElement>): boolean => event.dataTransfer.types.includes(PANE_TYPE)
  return {
    spot,
    handlers: {
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        if (!carries(event)) return
        event.preventDefault()
        setSpot(spotOf(event))
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSpot(undefined)
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        if (!carries(event)) return
        event.preventDefault()
        setSpot(undefined)
        dropPane(state, event.dataTransfer.getData(PANE_TYPE), id, spotOf(event))
      },
    },
  }
}

export function PaneFrame({ id, rect }: { id: string; rect: PaneRect | undefined }): React.JSX.Element {
  const { state } = useSession()
  const active = useAppState((s) => s.current === id)
  const frame = useRef<HTMLDivElement>(null)
  const { spot, handlers } = useDropSpot(id)
  const split = rect !== undefined
  const pane = useMemo(
    () => ({
      split,
      close: () => {
        closePane(state, id)
      },
    }),
    [split, state, id],
  )
  const touched = useRef(false)
  useEffect(() => {
    if (active && split && !touched.current) frame.current?.querySelector('textarea')?.focus()
    touched.current = false
  }, [active, split])
  const focus = (): void => {
    if (state.current === id) return
    touched.current = true
    select(state, id)
  }
  return (
    <div
      ref={frame}
      data-testid={`pane-${id}`}
      data-active={active}
      {...(split ? { [SPLIT_PANE]: true } : {})}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      onDropCapture={focus}
      style={frameOf(rect, active)}
      {...handlers}
    >
      <PaneContext.Provider value={pane}>
        <Chat tag={id} />
      </PaneContext.Provider>
      {spot === undefined ? null : (
        <div
          data-testid="pane-spot"
          data-spot={spot}
          style={{
            position: 'absolute',
            zIndex: 9,
            pointerEvents: 'none',
            boxSizing: 'border-box',
            borderRadius: 22,
            background: tokens.color.drop,
            border: `2px dashed ${tokens.color.accentL}`,
            ...HINTS[spot],
          }}
        />
      )}
    </div>
  )
}
