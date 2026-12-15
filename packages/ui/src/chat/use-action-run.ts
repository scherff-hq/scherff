import { invokeAction } from '@scherff/client'
import type { ActionButton } from '@scherff/sdk/browser'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '../session'

export function useActionRun(): { busy: ReadonlySet<string>; run: (button: ActionButton) => void } {
  const { api, state, toast: notify } = useSession()
  const running = useRef(new Set<string>())
  const alive = useRef(true)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())

  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )

  const run = useCallback(
    (button: ActionButton) => {
      if (running.current.has(button.id)) return
      running.current.add(button.id)
      setBusy(new Set(running.current))
      void invokeAction({ api, state, toast: notify }, button).finally(() => {
        running.current.delete(button.id)
        if (alive.current) setBusy(new Set(running.current))
      })
    },
    [api, state, notify],
  )
  return { busy, run }
}
