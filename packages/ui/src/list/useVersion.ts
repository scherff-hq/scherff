import { startTransition, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { subscribe } from '@scherff/client'
import { useSession } from '../session'

export function useStateVersion(): number {
  const { state } = useSession()
  const count = useRef(0)
  return useSyncExternalStore(
    (listener) =>
      subscribe(state, () => {
        count.current += 1
        listener()
      }),
    () => count.current,
  )
}

const OPEN_WINDOW_MS = 150
const OPEN_DELAY_MS = 30

const tapped = new WeakMap<object, number>()

export function markOpening(state: object): void {
  tapped.set(state, performance.now())
}

export function useDeferredStateVersion(): number {
  const { state } = useSession()
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const bump = (): void => {
      startTransition(() => {
        setVersion((count) => count + 1)
      })
    }
    const stop = subscribe(state, () => {
      if (performance.now() - (tapped.get(state) ?? Number.NEGATIVE_INFINITY) >= OPEN_WINDOW_MS) {
        if (timer !== undefined) clearTimeout(timer)
        timer = undefined
        bump()
        return
      }
      timer ??= setTimeout(() => {
        timer = undefined
        bump()
      }, OPEN_DELAY_MS)
    })
    return () => {
      stop()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [state])
  return version
}
