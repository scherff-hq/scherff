import { useEffect } from 'react'
import { parsePanes, restorePanes, subscribe } from '@scherff/client'
import { useSession } from '../session'

export const PANES_KEY = 'panes.layout'

export function usePaneMemory(): void {
  const { state, host } = useSession()
  const { storage } = host
  useEffect(() => {
    let stop: (() => void) | undefined
    let live = true
    const watch = (): void => {
      if (!live) return
      let kept = state.panes
      stop = subscribe(state, () => {
        if (state.panes === kept) return
        kept = state.panes
        const saving = kept === undefined ? storage.remove(PANES_KEY) : storage.set(PANES_KEY, JSON.stringify(kept))
        saving.catch(() => undefined)
      })
    }
    storage
      .get(PANES_KEY)
      .then((raw) => {
        const saved = parsePanes(raw)
        if (live && saved !== undefined) restorePanes(state, saved)
      })
      .catch(() => undefined)
      .finally(watch)
    return () => {
      live = false
      stop?.()
    }
  }, [state, storage])
}
