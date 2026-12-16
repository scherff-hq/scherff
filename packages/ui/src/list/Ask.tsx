import { createContext, useCallback, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { createFolderActions } from '@scherff/client'
import type { Ask, FolderActions, Shown } from '@scherff/client'
import { useSession } from '../session'

const windowAsk: Ask = {
  prompt: (text, initial) => window.prompt(text, initial),
  confirm: (text) => window.confirm(text),
}

const AskContext = createContext<Ask>(windowAsk)

export function AskProvider({ ask, children }: { ask?: Ask; children: ReactNode }): React.JSX.Element {
  return <AskContext.Provider value={ask ?? windowAsk}>{children}</AskContext.Provider>
}

export function useConfirm(): (text: Shown, action: Shown) => Promise<boolean> {
  const ask = useContext(AskContext)
  return useCallback((text) => Promise.resolve(ask.confirm(text)), [ask])
}

export function useFolderActions(): FolderActions {
  const { state, api, toast } = useSession()
  const ask = useContext(AskContext)
  return useMemo(() => createFolderActions(state, api, ask, toast), [state, api, ask, toast])
}
