import { createContext, useContext } from 'react'

export function useSafeBottom(): string {
  return 'env(safe-area-inset-bottom, 0px)'
}

export interface Insets {
  top: number
  left: number
  right: number
  bottom: number
}

export const InsetsOverrideContext = createContext<Insets>({ top: 0, left: 0, right: 0, bottom: 0 })

export function useSafeInsets(): Insets {
  return useContext(InsetsOverrideContext)
}
