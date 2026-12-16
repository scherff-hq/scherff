import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyValue } from '../host'
import { tokens } from '../theme/tokens'

export const DOCK_KEY = 'terminal.dock'

export function dockFits(viewport: number): boolean {
  return viewport >= tokens.size.termMin + tokens.size.termMainMin
}

export function clampPane(width: number, viewport: number): number {
  const most = Math.max(tokens.size.termMin, viewport - tokens.size.termMainMin)
  return Math.round(Math.min(Math.max(width, tokens.size.termMin), most))
}

export function paneWidth(share: number | undefined, viewport: number): number {
  return clampPane(viewport * (share ?? tokens.size.termDefaultShare), viewport)
}

export function shareOf(width: number, viewport: number): number {
  return width / viewport
}

export function parseShare(raw: string | null): number | undefined {
  if (raw === null) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 && value < 1 ? value : undefined
}

export interface Dock {
  width: number
  resizing: boolean
  begin: () => void
  move: (clientX: number) => void
  end: () => void
  reset: () => void
}

export function useDock(storage: KeyValue, viewport: number): Dock {
  const [share, setShare] = useState<number | undefined>(undefined)
  const [resizing, setResizing] = useState(false)
  const held = useRef<number | undefined>(undefined)
  useEffect(() => {
    let live = true
    storage
      .get(DOCK_KEY)
      .then((raw) => {
        if (live) setShare(parseShare(raw))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [storage])
  const begin = useCallback(() => {
    held.current = undefined
    setResizing(true)
  }, [])
  const move = useCallback(
    (clientX: number) => {
      held.current = shareOf(clampPane(viewport - clientX, viewport), viewport)
      setShare(held.current)
    },
    [viewport],
  )
  const end = useCallback(() => {
    setResizing(false)
    const kept = held.current
    held.current = undefined
    if (kept !== undefined) storage.set(DOCK_KEY, String(kept)).catch(() => undefined)
  }, [storage])
  const reset = useCallback(() => {
    setShare(undefined)
    storage.remove(DOCK_KEY).catch(() => undefined)
  }, [storage])
  return { width: paneWidth(share, viewport), resizing, begin, move, end, reset }
}
