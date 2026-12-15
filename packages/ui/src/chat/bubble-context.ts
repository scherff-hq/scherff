import type { Locale } from '@scherff/sdk/browser'
import { createContext, useContext } from 'react'

export interface BubbleInfo {
  own: boolean
  id?: string
  locale: Locale
}

export const BubbleContext = createContext<BubbleInfo>({ own: false, locale: 'en' })

export function useBubble(): BubbleInfo {
  return useContext(BubbleContext)
}
