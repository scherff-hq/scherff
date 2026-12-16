import { createContext, useContext } from 'react'
import type { ComponentRef } from 'react'
import type { View } from 'react-native'

export type Reveal = (node: ComponentRef<typeof View> | null) => void

export const RevealContext = createContext<Reveal>(() => undefined)

export function useReveal(): Reveal {
  return useContext(RevealContext)
}
