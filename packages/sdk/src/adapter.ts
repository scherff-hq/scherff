import type { PastSession, TermView } from '@scherff/protocol'
import type { TerminalInput } from './actions'
import type { DashboardState } from './dashboard'
import type { CoreEvent } from './events'
import type { Locale } from './i18n/keys'
import type { Ulid } from './ids'
import type { IntentResult, Intent } from './intents'
import type { Conversation, FileRef, Message } from './model'

export type RefKind = 'conversation' | 'message' | 'action' | 'file'

export interface AdapterRefs {
  put(kind: RefKind, coreId: Ulid, externalId: string): Promise<void>
  external(kind: RefKind, coreId: Ulid): Promise<string | undefined>
  core(kind: RefKind, externalId: string): Promise<Ulid | undefined>
  drop(kind: RefKind, coreId: Ulid): Promise<void>
}

export type TermOpened = TermView & { streamId: Ulid }

export interface FileContent {
  name: string
  mime: string
  bytes: Uint8Array
}

export interface AdapterLogEntry {
  level: 'info' | 'warn' | 'error'
  message: string
  data?: Record<string, unknown>
}

export interface MessagePage {
  beforeId?: Ulid
  limit?: number
}

export interface AdapterKv {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  list(prefix: string): Promise<{ key: string; value: unknown }[]>
}

export interface ReadStateEntry {
  conversationId: Ulid
  readUpTo?: Ulid
  unread: number
}

export interface AdapterTerm {
  open(conversationId: Ulid): Promise<TermOpened | Extract<IntentResult, { ok: false }>>
  input(streamId: Ulid, input: TerminalInput): Promise<IntentResult>
  close(streamId: Ulid): Promise<void>
}

export interface AdapterContext {
  locale: Locale
  messageRetentionDays: number | null
  subscribe(since: number, handler: (event: CoreEvent) => Promise<void> | void): () => void
  send(intent: Intent): Promise<IntentResult>
  conversations(): Promise<Conversation[]>
  messages(conversationId: Ulid, page?: MessagePage): Promise<Message[]>
  dashboard(): Promise<DashboardState>
  pastSessions(machineId: string, cwd: string, limit?: number, provider?: string): Promise<PastSession[]>
  refs: AdapterRefs
  kv: AdapterKv
  dataDir: string
  readState(): Promise<ReadStateEntry[]>
  lastSeq(): Promise<number>
  files: {
    read(fileId: Ulid): Promise<FileContent | undefined>
    poster(fileId: Ulid): Promise<Uint8Array | undefined>
    put(bytes: Uint8Array, name: string): Promise<FileRef>
  }
  term: AdapterTerm
  log(entry: AdapterLogEntry): void
}

export interface Adapter {
  id: string
  start(ctx: AdapterContext): Promise<void>
  stop(): Promise<void>
}
