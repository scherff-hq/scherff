import { useState } from 'react'
import { ui } from '@scherff/client'
import type { Fetcher } from './fetch'
import type { PairTarget } from './link'
import { failureText, pairWithHub } from './pair'

export interface Pairing {
  error: string | undefined
  busy: boolean
  fail: (message: string) => void
  start: (target: PairTarget) => void
}

export function usePairing(fetcher: Fetcher, deviceName: string, appVersion: string, onPaired: (origin: string, token: string) => void): Pairing {
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const start = (target: PairTarget): void => {
    setBusy(true)
    setError(undefined)
    void pairWithHub(fetcher, { origin: target.origin, code: target.code, name: deviceName, appVersion }).then((outcome) => {
      if (outcome.kind === 'paired') {
        onPaired(target.origin, outcome.token)
        return
      }
      const { key, params } = failureText(outcome)
      setError(ui(key, params))
      setBusy(false)
    })
  }
  return { error, busy, fail: setError, start }
}
