import { useEffect, useState } from 'react'
import { useHost } from '../host'
import type { UiHost } from '../host'
import { hostCache } from './hostCache'

const cacheOf = hostCache()
const flightsOf = hostCache<Promise<string>>()

export function forgetFileUrl(host: UiHost, fileId: string): void {
  const found = cacheOf(host).get(fileId)
  cacheOf(host).delete(fileId)
  if (found?.startsWith('blob:') === true) URL.revokeObjectURL(found)
}

function request(host: UiHost, fileId: string): Promise<string> {
  const flights = flightsOf(host)
  let flight = flights.get(fileId)
  if (flight === undefined) {
    flight = host.fileUrl(fileId)
    flights.set(fileId, flight)
    flight.then(
      (found) => {
        cacheOf(host).set(fileId, found)
        flights.delete(fileId)
      },
      () => {
        flights.delete(fileId)
      },
    )
  }
  return flight
}

export function useFileUrl(fileId: string, wanted = true, onFail?: () => void): string | undefined {
  const host = useHost()
  const cache = cacheOf(host)
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!wanted || cache.has(fileId)) return undefined
    let live = true
    void request(host, fileId).then(
      () => {
        if (live) refresh((count) => count + 1)
      },
      onFail === undefined
        ? undefined
        : () => {
            if (live) onFail()
          },
    )
    return () => {
      live = false
    }
  }, [host, cache, fileId, wanted, onFail])
  return wanted ? cache.get(fileId) : undefined
}
