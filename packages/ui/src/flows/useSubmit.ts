import { useEffect, useRef, useState } from 'react'

export function useSubmit(run: () => Promise<boolean>, blocked: boolean, onClose: () => void): { busy: boolean; start: () => void } {
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const start = (): void => {
    if (blocked || busy) return
    setBusy(true)
    void run()
      .then((ok) => {
        if (ok) onClose()
      })
      .finally(() => {
        if (alive.current) setBusy(false)
      })
  }
  return { busy, start }
}
