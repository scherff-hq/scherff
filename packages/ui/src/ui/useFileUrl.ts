import { useEffect, useState } from 'react'
import { useHost } from '../host'
import type { UiHost } from '../host'

const known = new WeakMap<UiHost, Map<string, string>>()

function cacheOf(host: UiHost): Map<string, string> {
  let found = known.get(host)
  if (found === undefined) {
    found = new Map()
    known.set(host, found)
  }
  return found
}

export function useFileUrl(fileId: string, wanted = true): string | undefined {
  const host = useHost()
  const cache = cacheOf(host)
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!wanted || cache.has(fileId)) return undefined
    let live = true
    void host.fileUrl(fileId).then((found) => {
      cache.set(fileId, found)
      if (live) refresh((count) => count + 1)
    })
    return () => {
      live = false
    }
  }, [host, cache, fileId, wanted])
  return cache.get(fileId)
}
