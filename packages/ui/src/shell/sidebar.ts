import { useCallback, useMemo, useRef, useState } from 'react'
import { SIDEBAR_MAX_SHARE, SIDEBAR_MIN, SIDEBAR_RAIL, SIDEBAR_SNAP, applyFrame, ui } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { useToast } from './Toast'

const SIDE_GUTTER = 24
const DOUBLE_TAP_MS = 300
export const SIDE_LEFT = 16

function clampWidth(width: number, viewport: number): number {
  if (width < SIDEBAR_SNAP) return SIDEBAR_RAIL
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN), Math.max(SIDEBAR_MIN, viewport * SIDEBAR_MAX_SHARE)))
}

export function sideWidth(stored: number | undefined, viewport: number): { width: number; rail: boolean } {
  const rail = stored === SIDEBAR_RAIL
  const wanted = (stored ?? tokens.size.listDefault) - SIDE_GUTTER
  const least = rail ? 0 : tokens.size.listMin - SIDE_GUTTER
  const most = (viewport * tokens.size.listMaxViewport) / 100 - SIDE_GUTTER
  return { width: Math.max(least, Math.min(wanted, most)), rail }
}

export interface Sidebar {
  stored: number | undefined
  rail: boolean
  resizing: boolean
  begin: (left: number) => void
  move: (clientX: number, viewport: number) => void
  end: () => void
  release: (moved: boolean, at: number) => void
  reset: () => void
}

export function useSidebar(): Sidebar {
  const { state, api } = useSession()
  const toast = useToast()
  const prefs = useAppState((s) => s.prefs.sidebarWidth)
  const [local, setLocal] = useState<{ value: number | undefined } | undefined>(undefined)
  const [resizing, setResizing] = useState(false)
  const left = useRef(0)
  const held = useRef<number | undefined>(undefined)
  const lastTap = useRef(0)
  const save = useCallback(
    async (width: number | null): Promise<void> => {
      try {
        applyFrame(state, { kind: 'prefs', prefs: await api.setPrefs({ sidebarWidth: width }) })
      } catch {
        toast(ui('list.failed'), 'error')
      }
      setLocal(undefined)
    },
    [api, state, toast],
  )
  const stored = local === undefined ? prefs : local.value
  const controls = useMemo(() => {
    const end = () => {
      setResizing(false)
      const width = held.current
      held.current = undefined
      if (width !== undefined) void save(width)
    }
    const reset = () => {
      setLocal({ value: undefined })
      void save(null)
    }
    return {
      begin: (origin: number) => {
        left.current = origin
        held.current = undefined
        setResizing(true)
      },
      move: (clientX: number, viewport: number) => {
        held.current = clampWidth(clientX - left.current, viewport)
        setLocal({ value: held.current })
      },
      end,
      release: (moved: boolean, at: number) => {
        end()
        if (!moved && at - lastTap.current < DOUBLE_TAP_MS) reset()
        lastTap.current = moved ? 0 : at
      },
      reset,
    }
  }, [save])
  return { stored, rail: stored === SIDEBAR_RAIL, resizing, ...controls }
}
