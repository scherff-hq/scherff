import { useEffect, useState } from 'react'

const NOW_TICK_MS = 30_000

export function useNow(tick = NOW_TICK_MS): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, tick)
    return () => {
      clearInterval(timer)
    }
  }, [tick])
  return now
}
