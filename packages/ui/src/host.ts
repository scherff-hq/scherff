import { createContext, useContext } from 'react'
import type { ComponentType } from 'react'
import type { SocketFactory } from '@scherff/client'

export interface KeyValue {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
  keys(): Promise<string[]>
}

export interface PickedFile {
  name: string
  type: string
  size: number
  uri: string
  file?: Blob
}

export interface TerminalChrome {
  expanded: boolean
  onToggleExpand: () => void
  onPopOut?: () => void
}

export interface TerminalViewProps {
  sessionId: string
  onExit?: () => void
  chrome?: TerminalChrome
}

export interface UiHost {
  platform: 'web' | 'android' | 'ios' | 'desktop'
  storage: KeyValue
  openUrl(url: string): void
  pickFiles(opts: { multiple: boolean }): Promise<PickedFile[]>
  copy(text: string): Promise<void>
  fileUrl(fileId: string): Promise<string>
  download(fileId: string, name: string): Promise<void>
  TerminalView: ComponentType<TerminalViewProps>
  popOut?: (sessionId: string) => boolean
  popout?: { sessionId: string; close: () => void }
  hub: { origin: string; auth: 'cookie' | { bearer: string } }
  socketFactory?: SocketFactory
  pairAgain?: () => void
  onOutdated?: () => void
  onUnauthorized?: () => void
  onLoggedOut?: () => void
  checkForUpdates?: () => Promise<'ready' | 'current'>
}

export const HostContext = createContext<UiHost | undefined>(undefined)

export function useHost(): UiHost {
  const host = useContext(HostContext)
  if (host === undefined) throw new Error('useHost needs a HostContext provider')
  return host
}
