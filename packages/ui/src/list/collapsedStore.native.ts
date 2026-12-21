import { useEffect, useMemo, useReducer, useState } from 'react'
import { createCollapsed } from '@scherff/client'
import type { Collapsed } from '@scherff/client'
import { useHost } from '../host'

const KEYS = ['scherff.collapsed', 'scherff.collapsed.live', 'scherff.collapsed.quota']

export function useCollapsed(): Collapsed {
  const host = useHost()
  const [, bump] = useReducer((count: number) => count + 1, 0)
  const [seed, setSeed] = useState<Map<string, string> | undefined>(undefined)
  useEffect(() => {
    let live = true
    void Promise.all(KEYS.map((key) => host.storage.get(key))).then((values) => {
      if (!live) return
      setSeed(new Map(KEYS.flatMap((key, at) => (values[at] === null || values[at] === undefined ? [] : [[key, values[at]] as [string, string]]))))
    })
    return () => {
      live = false
    }
  }, [host])
  const store = useMemo(
    () =>
      createCollapsed({
        getItem: (key) => seed?.get(key) ?? null,
        setItem: (key, value) => {
          seed?.set(key, value)
          void host.storage.set(key, value)
        },
      }),
    [seed, host],
  )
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
