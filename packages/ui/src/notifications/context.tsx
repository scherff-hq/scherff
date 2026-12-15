import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

export interface Notifications {
  open: boolean
  toggle: () => void
  close: () => void
}

const NotificationsContext = createContext<Notifications | undefined>(undefined)

export function useNotifications(): Notifications {
  const value = useContext(NotificationsContext)
  if (value === undefined) throw new Error('useNotifications needs a NotificationsProvider')
  return value
}

export function NotificationsProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
  }, [])
  const toggle = useCallback(() => {
    setOpen((now) => !now)
  }, [])
  const value = useMemo(() => ({ open, toggle, close }), [open, toggle, close])
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}
