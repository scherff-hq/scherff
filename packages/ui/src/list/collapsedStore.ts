import { useMemo, useReducer } from 'react'
import { createCollapsed } from '@scherff/client'
import type { Collapsed } from '@scherff/client'

export function useCollapsed(): Collapsed {
  const [, bump] = useReducer((count: number) => count + 1, 0)
  const store = useMemo(() => createCollapsed(window.localStorage), [])
  return useMemo(
    () => ({
      has: store.has,
      toggle(tab, id) {
        store.toggle(tab, id)
        bump()
      },
    }),
    [store],
  )
}
