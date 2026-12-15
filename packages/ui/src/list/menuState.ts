import { useCallback, useMemo, useRef, useState } from 'react'
import type { Shown } from '@scherff/client'
import type { MenuApi, MenuItem, MenuOptions } from './menuTypes'
import type { Point } from './press'

export interface MenuState<T> {
  open: T | undefined
  close: () => void
  api: MenuApi
}

export function useMenuState<T extends { owner: string | undefined }>(
  build: (at: Point, title: Shown | undefined, items: MenuItem[], options?: MenuOptions) => T,
): MenuState<T> {
  const [open, setOpen] = useState<T | undefined>(undefined)
  const held = useRef<T | undefined>(undefined)
  const close = useCallback(() => {
    held.current = undefined
    setOpen(undefined)
  }, [])
  const show = useCallback(
    (at: Point, title: Shown | undefined, items: MenuItem[], options?: MenuOptions) => {
      const next = build(at, title, items, options)
      held.current = next
      setOpen(next)
    },
    [build],
  )
  const api = useMemo<MenuApi>(() => ({ show, close, ownedBy: (owner) => held.current?.owner === owner }), [show, close])
  return { open, close, api }
}
