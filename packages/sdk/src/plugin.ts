import type { PluginClock } from '@scherff/protocol'
import type { DashboardAction } from './actions'
import type { AdapterContext } from './adapter'
import type { Block } from './blocks'
import type { PluginDashboardButton } from './dashboard'
import type { Ulid } from './ids'
import type { IntentResult } from './intents'
import type { Conversation, FileRef } from './model'

export type { AgentPlugin, AgentPluginContext, PluginClock, ProviderCommand } from '@scherff/protocol'

export type PluginRefusal = Extract<IntentResult, { ok: false }>

export interface PluginPost {
  blocks: Block[]
  buttons?: DashboardAction[][]
  notify: boolean
  replyTo?: Ulid
}

export type PluginEdit = Pick<PluginPost, 'blocks' | 'buttons'>

export type PluginPosted = { ok: true; messageId: Ulid } | PluginRefusal

export type PluginDone = { ok: true } | PluginRefusal

export type PluginFilePut = { ok: true; file: FileRef } | PluginRefusal

export interface PluginSessionRequest {
  machineId: string
  cwd: string
  name: string
  prompt: string
  files: FileRef[]
  provider?: string
  accountId?: string
  model?: string
  conversationId?: Ulid
}

export type PluginSessionStarted = { ok: true; conversationId: Ulid } | PluginRefusal

export type PluginActionHandler = (payload: unknown) => Promise<IntentResult> | IntentResult

export interface PluginHooks {
  onUserMessage?(conversation: Conversation, text: string, messageId: Ulid): Promise<void> | void
  onUserFile?(conversation: Conversation, file: FileRef, caption: string | undefined, messageId: Ulid): Promise<void> | void
  claimControlText?(text: string): Promise<boolean> | boolean
}

export type PluginDashboardEntry = Omit<PluginDashboardButton, 'plugin'>

export interface PluginHandle {
  conversations: {
    open(input: { title: string }): Promise<Conversation>
    close(conversationId: Ulid): Promise<PluginDone>
    reopen(conversationId: Ulid): Promise<PluginDone>
  }
  post(conversationId: Ulid, post: PluginPost): Promise<PluginPosted>
  edit(messageId: Ulid, edit: PluginEdit): Promise<PluginDone>
  delete(messageId: Ulid): Promise<PluginDone>
  files: { put(bytes: Uint8Array, name: string, mime: string): Promise<PluginFilePut> }
  actions(handlers: Record<string, PluginActionHandler>): void
  hooks(hooks: PluginHooks): void
  onAgent(kind: string, handler: (machineId: string, payload: unknown) => void): void
  sendAgent(machineId: string, kind: string, payload: unknown): boolean
  dashboardButtons(buttons: PluginDashboardEntry[]): void
  startSession(request: PluginSessionRequest): Promise<PluginSessionStarted>
  readonly clock: PluginClock
}

export interface HubPluginContext extends AdapterContext {
  plugin: PluginHandle
}

export interface HubPlugin {
  id: string
  start(ctx: HubPluginContext): Promise<void>
  stop(): Promise<void>
}
