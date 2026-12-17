import { useEffect, useState } from 'react'
import { useHost } from '../host'
import { hostCache } from './hostCache'

const cacheOf = hostCache()

export function usePosterUrl(fileId: string): string | undefined {
  const host = useHost()
  const cache = cacheOf(host)
  const [failed, setFailed] = useState(false)
  const [, refresh] = useState(0)
  useEffect(() => {
    if (failed || cache.has(fileId)) return undefined
    let live = true
    host.posterUrl(fileId).then(
      (found) => {
        cache.set(fileId, found)
        if (live) refresh((count) => count + 1)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [host, cache, fileId, failed])
  return cache.get(fileId)
}
