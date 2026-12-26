import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { controlOf, subscribe } from '@scherff/client'
import type { SubagentSnapshot } from '@scherff/client'
import { createLoginRun } from '../flows/login-run'
import type { LoginRun } from '../flows/login-run'
import { BodyDialogs } from '../flows/Dialogs'
import { NotificationsProvider } from '../notifications/context'
import { useAppState, useSession } from '../session'
import { FloatHost } from '../ui/Floating'
import type { View } from './views'

interface ControlFlows {
  newSession: () => void
  resume: () => void
  addRepo: () => void
  addMachine: () => void
  addAccount: () => void
  moveChat: (conversationId: string) => void
}

type DialogKind = 'new' | 'resume' | 'machine' | 'account'
export type DialogHost = 'santral' | 'body'
type Dialog = { host: DialogHost } & ({ kind: DialogKind } | { kind: 'move'; conversationId: string })

interface SessionSheetState {
  id: string | undefined
  open: (id: string) => void
  close: () => void
  agents: Record<string, SubagentSnapshot>
  setAgents: (id: string, snapshot: SubagentSnapshot) => void
}

export interface Control {
  sessionSheet: SessionSheetState
  open: boolean
  dialog: Dialog | undefined
  closeDialog: () => void
  repoRun: number
  login: LoginRun
  start: View
  openSantral: (view?: View) => void
  closeSantral: (refocus?: boolean) => void
  toggle: () => void
  available: () => boolean
  focusOpener: () => void
  registerOpener: (focus: (() => void) | undefined) => void
  flows: ControlFlows
}

const ControlContext = createContext<Control | undefined>(undefined)

export function useControl(): Control {
  const control = useContext(ControlContext)
  if (control === undefined) throw new Error('useControl needs a ControlProvider')
  return control
}

function useFlows(open: boolean): Pick<Control, 'dialog' | 'closeDialog' | 'repoRun' | 'flows'> & {
  dropSantralDialog: () => void
} {
  const [dialog, setDialog] = useState<Control['dialog']>(undefined)
  const [repoRun, setRepoRun] = useState(0)
  const flows = useMemo<ControlFlows>(
    () => ({
      newSession: () => {
        setDialog({ kind: 'new', host: open ? 'santral' : 'body' })
      },
      resume: () => {
        setDialog({ kind: 'resume', host: open ? 'santral' : 'body' })
      },
      addRepo: () => {
        setRepoRun((count) => count + 1)
      },
      addMachine: () => {
        setDialog({ kind: 'machine', host: open ? 'santral' : 'body' })
      },
      addAccount: () => {
        setDialog({ kind: 'account', host: open ? 'santral' : 'body' })
      },
      moveChat: (conversationId) => {
        setDialog({ kind: 'move', conversationId, host: open ? 'santral' : 'body' })
      },
    }),
    [open],
  )
  const closeDialog = useCallback(() => {
    setDialog(undefined)
  }, [])
  const dropSantralDialog = useCallback(() => {
    setDialog((now) => (now?.host === 'santral' ? undefined : now))
  }, [])
  return { dialog, closeDialog, repoRun, flows, dropSantralDialog }
}

function useLoginRun(): LoginRun {
  const { state, api, toast } = useSession()
  const login = useMemo(() => createLoginRun({ state, api, toast }), [state, api, toast])
  useEffect(() => login.dispose, [login])
  return login
}

function WithBody({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <NotificationsProvider>
      <FloatHost>
        {children}
        <BodyDialogs />
      </FloatHost>
    </NotificationsProvider>
  )
}

function useMemoryPrompt(openSantral: (view: View) => void): void {
  const { state } = useSession()
  const prompt = useAppState((now) => now.dashboard?.memory?.prompt === true)
  const prompted = useRef(false)
  useEffect(() => {
    if (!prompt || prompted.current || controlOf(state) === undefined) return
    prompted.current = true
    openSantral('memory')
  }, [prompt, state, openSantral])
}

function useOpenSantral(
  state: ReturnType<typeof useSession>['state'],
  overRef: { current: string | undefined },
  setOpen: (open: boolean) => void,
  setStart: (view: View) => void,
): (view?: View) => void {
  return useCallback(
    (view: View = 'cards') => {
      if (controlOf(state) === undefined) return
      overRef.current = state.current
      setStart(view)
      setOpen(true)
    },
    [state, overRef, setOpen, setStart],
  )
}

function useCloseOnSwitch(state: ReturnType<typeof useSession>['state'], open: boolean, over: { current: string | undefined }, closeSantral: () => void): void {
  useEffect(
    () =>
      subscribe(state, () => {
        if (open && state.current !== over.current) closeSantral()
      }),
    [state, open, over, closeSantral],
  )
}

function useSessionSheet(): SessionSheetState {
  const [id, setId] = useState<string | undefined>(undefined)
  const [agents, setAgentsState] = useState<Record<string, SubagentSnapshot>>({})
  const open = useCallback((target: string) => {
    setId(target)
  }, [])
  const close = useCallback(() => {
    setId(undefined)
  }, [])
  const setAgents = useCallback((target: string, snapshot: SubagentSnapshot) => {
    setAgentsState((now) => ({ ...now, [target]: snapshot }))
  }, [])
  return useMemo(() => ({ id, open, close, agents, setAgents }), [id, open, close, agents, setAgents])
}

export function ControlProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const { state } = useSession()
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<View>('cards')
  const { dialog, closeDialog, repoRun, flows, dropSantralDialog } = useFlows(open)
  const login = useLoginRun()
  const sessionSheet = useSessionSheet()
  const over = useRef<string | undefined>(undefined)
  const opener = useRef<(() => void) | undefined>(undefined)
  const registerOpener = useCallback((focus: (() => void) | undefined) => {
    opener.current = focus
  }, [])
  const available = useCallback(() => controlOf(state) !== undefined, [state])
  const closeSantral = useCallback(
    (refocus = false) => {
      setOpen(false)
      setStart('cards')
      dropSantralDialog()
      login.clear()
      over.current = undefined
      if (refocus) opener.current?.()
    },
    [login, dropSantralDialog],
  )
  const openSantral = useOpenSantral(state, over, setOpen, setStart)
  useMemoryPrompt(openSantral)
  useCloseOnSwitch(state, open, over, closeSantral)
  const value = useMemo<Control>(
    () => ({
      sessionSheet,
      open,
      dialog,
      closeDialog,
      repoRun,
      login,
      start,
      openSantral,
      closeSantral,
      toggle: () => {
        if (open) closeSantral(true)
        else openSantral()
      },
      available,
      focusOpener: () => opener.current?.(),
      registerOpener,
      flows,
    }),
    [open, dialog, closeDialog, repoRun, login, start, openSantral, closeSantral, available, registerOpener, flows, sessionSheet],
  )
  return (
    <ControlContext.Provider value={value}>
      <WithBody>{children}</WithBody>
    </ControlContext.Provider>
  )
}
