import { useEffect, useRef } from 'react'

export function useAlive(): React.RefObject<boolean> {
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  return alive
}
