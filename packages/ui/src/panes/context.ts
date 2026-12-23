import { createContext, useContext } from 'react'

export const SPLIT_PANE = 'data-split'

export interface PaneState {
  split: boolean
  close: () => void
}

export const PaneContext = createContext<PaneState>({ split: false, close: () => undefined })

export function usePane(): PaneState {
  return useContext(PaneContext)
}
