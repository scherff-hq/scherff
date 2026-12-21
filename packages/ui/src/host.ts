import { createContext, useContext } from 'react'
import type { ComponentType } from 'react'
import type { RecordedAudio, SocketFactory } from '@scherff/client'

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

export interface FetchOptions {
  onProgress: (received: number, total: number) => void
  signal: AbortSignal
}

export interface PlayerProps {
  uri: string
  kind: 'video' | 'audio'
}

export interface LocalFiles {
  cached(fileId: string): Promise<string | undefined>
  fetch(fileId: string, name: string, options: FetchOptions): Promise<string>
  open(uri: string, name: string, mime: string): Promise<void>
  share(uri: string, name: string, mime: string): Promise<void>
  save(uri: string, name: string, mime: string): Promise<void>
  Player: ComponentType<PlayerProps>
}

export interface VoiceRecorder {
  start(): Promise<'ok' | 'denied'>
  stop(): Promise<RecordedAudio>
  cancel(): void
}

export interface GalleryItem extends PickedFile {
  id: string
  durationMs?: number
}

export type GalleryAccess = 'all' | 'some' | 'denied'

export interface Gallery {
  access(): Promise<GalleryAccess>
  recent(offset: number, limit: number): Promise<GalleryItem[]>
  pick(): Promise<PickedFile[]>
  capture(): Promise<PickedFile | 'denied' | undefined>
}

export interface SharedContent {
  text: string
  files: PickedFile[]
}

export interface Shares {
  take(): Promise<SharedContent | undefined>
  watch(listener: () => void): () => void
}

export interface UiHost {
  platform: 'web' | 'android' | 'ios' | 'desktop'
  storage: KeyValue
  openUrl(url: string): void
  pickFiles(opts: { multiple: boolean }): Promise<PickedFile[]>
  copy(text: string): Promise<void>
  fileUrl(fileId: string): Promise<string>
  posterUrl(fileId: string): Promise<string>
  download(fileId: string, name: string): Promise<void>
  files?: LocalFiles
  gallery?: Gallery
  shares?: Shares
  recorder?: VoiceRecorder
  audioForm?: (audio: RecordedAudio) => FormData
  TerminalView: ComponentType<TerminalViewProps>
  popOut?: (sessionId: string) => boolean
  popout?: { sessionId: string; close: () => void }
  hub: { origin: string; auth: 'cookie' | { bearer: string } }
  socketFactory?: SocketFactory
  pairAgain?: () => void
  onOutdated?: () => void
  onUnauthorized?: () => void
  onLoggedOut?: () => void
  checkForUpdates?: () => Promise<'ready' | 'current' | 'app'>
  appVersion?: string
}

export const HostContext = createContext<UiHost | undefined>(undefined)

export function useHost(): UiHost {
  const host = useContext(HostContext)
  if (host === undefined) throw new Error('useHost needs a HostContext provider')
  return host
}
