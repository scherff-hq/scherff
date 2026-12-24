import { FILE_PUT_MAX_BYTES, PLUGIN_NAME } from '@scherff/protocol'
import type { PluginClock } from '@scherff/protocol'
import type { DashboardAction } from '../actions'
import { PLUGIN_DASHBOARD_BUTTONS_MAX } from '../dashboard'
import type { PluginDashboardButton } from '../dashboard'
import type { Ulid } from '../ids'
import type { IntentResult } from '../intents'
import type { Conversation, Message } from '../model'
import type {
  HubPluginContext,
  PluginActionHandler,
  PluginDashboardEntry,
  PluginEdit,
  PluginFilePut,
  PluginHandle,
  PluginHooks,
  PluginPost,
  PluginRefusal,
  PluginSessionRequest,
  PluginSessionStarted,
} from '../plugin'
import { rig } from './rig'
import type { Rig } from './rig'
import { ulid } from './samples'

export type SessionOutcome = 'starts' | 'times_out'

export interface RigSessions {
  requests: PluginSessionRequest[]
  delivered: string[]
  outcome: SessionOutcome
  offlineMachines: Set<string>
}

export interface PluginRig {
  ctx: HubPluginContext
  handle: PluginHandle
  rigged: Rig
  pluginId: string
  conversations: Map<Ulid, Conversation>
  messages: Map<Ulid, Message>
  posts: { conversationId: Ulid; messageId: Ulid }[]
  edits: { messageId: Ulid }[]
  deletes: Ulid[]
  actions: Map<string, PluginActionHandler>
  hooks: PluginHooks | undefined
  agentHandlers: Map<string, (machineId: string, payload: unknown) => void>
  agentSends: { machineId: string; kind: string; payload: unknown }[]
  buttons: PluginDashboardButton[]
  online: Set<string>
  sessions: RigSessions
  invoke(kind: string, payload?: unknown, plugin?: string): Promise<IntentResult>
  agentSays(machineId: string, kind: string, payload: unknown): void
  controlConversationId: Ulid
  foreign: { sessionConversationId: Ulid; otherPluginConversationId: Ulid; sessionMessageId: Ulid; otherPluginMessageId: Ulid }
}

export interface PluginRigOptions {
  id?: string
  machineId?: string
}

const GENERIC_FAILURE: PluginRefusal = { ok: false, code: 'internal' }

function refuse(code: PluginRefusal['code']): PluginRefusal {
  return { ok: false, code }
}

function conversationOf(id: Ulid, over: Partial<Conversation>): Conversation {
  return { id, kind: 'session', title: 'Fixed', status: 'open', createdAt: 1, updatedAt: 1, ...over }
}

function messageOf(id: Ulid, conversationId: Ulid, author: Message['author']): Message {
  return { id, conversationId, author, blocks: [{ type: 'markdown', text: 'x' }], actions: [], notify: false, createdAt: 1 }
}

function allowedButtons(pluginId: string, rows: DashboardAction[][] | undefined): boolean {
  return (rows ?? []).flat().every((b) => b.action.type === 'plugin.action' && b.action.plugin === pluginId)
}

function fakeClock(): PluginClock {
  let now = 1_700_000_000_000
  return {
    now: () => now++,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>)
    },
  }
}

interface Parts {
  pluginId: string
  conversations: Map<Ulid, Conversation>
  messages: Map<Ulid, Message>
  fresh: () => Ulid
  posts: PluginRig['posts']
  edits: PluginRig['edits']
  deletes: Ulid[]
  files: Set<Ulid>
  sessions: RigSessions
  online: Set<string>
}

function ownConversation(parts: Parts, id: Ulid): Conversation | undefined {
  const found = parts.conversations.get(id)
  return found?.kind === 'plugin' && found.plugin === parts.pluginId ? found : undefined
}

function ownMessage(parts: Parts, id: Ulid): Message | PluginRefusal {
  const found = parts.messages.get(id)
  if (found === undefined) return refuse('invalid_command')
  return found.author.kind === 'plugin' && found.author.plugin === parts.pluginId ? found : refuse('not_supported')
}

function setStatus(parts: Parts, id: Ulid, status: Conversation['status']): PluginRefusal | { ok: true } {
  const found = parts.conversations.get(id)
  if (found === undefined) return refuse('invalid_command')
  if (ownConversation(parts, id) === undefined) return refuse('not_supported')
  parts.conversations.set(id, { ...found, status })
  return { ok: true }
}

function conversationApi(parts: Parts): PluginHandle['conversations'] {
  return {
    open: (input) => {
      const opened = conversationOf(parts.fresh(), { kind: 'plugin', plugin: parts.pluginId, title: input.title })
      parts.conversations.set(opened.id, opened)
      return Promise.resolve(opened)
    },
    close: (id) => Promise.resolve(setStatus(parts, id, 'closed')),
    reopen: (id) => Promise.resolve(setStatus(parts, id, 'open')),
  }
}

function post(parts: Parts, conversationId: Ulid, input: PluginPost): PluginRefusal | { ok: true; messageId: Ulid } {
  const target = parts.conversations.get(conversationId)
  if (target === undefined) return refuse('invalid_command')
  if (target.kind !== 'control' && ownConversation(parts, conversationId) === undefined) return refuse('not_supported')
  if (!allowedButtons(parts.pluginId, input.buttons)) return refuse('not_supported')
  const created = messageOf(parts.fresh(), conversationId, { kind: 'plugin', plugin: parts.pluginId })
  parts.messages.set(created.id, {
    ...created,
    blocks: input.blocks,
    notify: input.notify,
    actions: (input.buttons ?? []).map((row) => row.map((b) => ({ id: parts.fresh(), action: b.action, label: b.label }))),
  })
  parts.posts.push({ conversationId, messageId: created.id })
  return { ok: true, messageId: created.id }
}

function edit(parts: Parts, messageId: Ulid, input: PluginEdit): PluginRefusal | { ok: true } {
  const found = ownMessage(parts, messageId)
  if ('ok' in found) return found
  if (!allowedButtons(parts.pluginId, input.buttons)) return refuse('not_supported')
  parts.messages.set(messageId, { ...found, blocks: input.blocks, editedAt: 2 })
  parts.edits.push({ messageId })
  return { ok: true }
}

function remove(parts: Parts, messageId: Ulid): PluginRefusal | { ok: true } {
  const found = ownMessage(parts, messageId)
  if ('ok' in found) return found
  parts.messages.set(messageId, { ...found, deletedAt: 3 })
  parts.deletes.push(messageId)
  return { ok: true }
}

function putFile(parts: Parts, bytes: Uint8Array, name: string, mime: string): PluginFilePut {
  if (bytes.byteLength > FILE_PUT_MAX_BYTES) return { ok: false, code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } }
  const file = { fileId: parts.fresh(), name, size: bytes.byteLength, mime }
  parts.files.add(file.fileId)
  return { ok: true, file }
}

function invalidField(request: PluginSessionRequest, files: Set<Ulid>): string | undefined {
  if (request.machineId === '') return 'machineId'
  if (request.cwd === '') return 'cwd'
  if (request.prompt === '') return 'prompt'
  return request.files.every((f) => files.has(f.fileId)) ? undefined : 'files'
}

function handedOver(parts: Parts, id: Ulid): Conversation | PluginRefusal {
  const known = parts.conversations.get(id)
  if (known === undefined) return { ok: false, code: 'invalid_command', params: { field: 'conversationId' } }
  const own = ownConversation(parts, id)
  if (own === undefined) return refuse('not_supported')
  return own.status === 'open' ? own : { ok: false, code: 'invalid_command', params: { field: 'conversationId' } }
}

function startSession(parts: Parts, request: PluginSessionRequest): PluginSessionStarted {
  const field = invalidField(request, parts.files)
  if (field !== undefined) return { ok: false, code: 'invalid_command', params: { field } }
  if (parts.sessions.offlineMachines.has(request.machineId)) return refuse('offline')
  if (!parts.online.has(request.machineId)) return refuse('no_machine')
  const { conversationId } = request
  const handed = conversationId === undefined ? undefined : handedOver(parts, conversationId)
  if (handed !== undefined && 'ok' in handed) return handed
  parts.sessions.requests.push(request)
  if (parts.sessions.outcome === 'times_out') return refuse('not_ready')
  parts.sessions.delivered.push(request.prompt)
  const { machineId, cwd, provider = 'claude' } = request
  const opened: Conversation = {
    ...(handed ?? conversationOf(parts.fresh(), { title: request.name })),
    kind: 'session',
    machineId,
    cwd,
    provider,
  }
  parts.conversations.set(opened.id, opened)
  return { ok: true, conversationId: opened.id }
}

interface Box {
  hooks: PluginHooks | undefined
  buttons: PluginDashboardButton[]
}

interface AgentState {
  handlers: Map<string, (machineId: string, payload: unknown) => void>
  sends: PluginRig['agentSends']
  online: Set<string>
}

function buildHandle(parts: Parts, box: Box, actions: Map<string, PluginActionHandler>, agent: AgentState): PluginHandle {
  return {
    conversations: conversationApi(parts),
    post: (conversationId, input) => Promise.resolve(post(parts, conversationId, input)),
    edit: (messageId, input) => Promise.resolve(edit(parts, messageId, input)),
    delete: (messageId) => Promise.resolve(remove(parts, messageId)),
    files: { put: (bytes, name, mime) => Promise.resolve(putFile(parts, bytes, name, mime)) },
    actions(handlers) {
      actions.clear()
      for (const [kind, handler] of Object.entries(handlers)) actions.set(kind, handler)
    },
    hooks(hooks) {
      box.hooks = hooks
    },
    onAgent(kind, handler) {
      agent.handlers.set(kind, handler)
    },
    sendAgent(target, kind, payload) {
      if (!agent.online.has(target)) return false
      agent.sends.push({ machineId: target, kind, payload })
      return true
    },
    dashboardButtons(entries) {
      box.buttons = checked(parts.pluginId, entries)
    },
    startSession: (request) => Promise.resolve(startSession(parts, request)),
    clock: fakeClock(),
  }
}

function counter(start: number): () => Ulid {
  let n = start
  return () => ulid(n++)
}

interface PartsInput {
  pluginId: string
  state: ReturnType<typeof seed>
  online: Set<string>
  sessions: RigSessions
}

function newParts(input: PartsInput): Parts {
  return {
    pluginId: input.pluginId,
    conversations: input.state.conversations,
    messages: input.state.messages,
    fresh: counter(100),
    posts: [],
    edits: [],
    deletes: [],
    files: new Set(),
    sessions: input.sessions,
    online: input.online,
  }
}

export function pluginRig(options: PluginRigOptions = {}): PluginRig {
  const pluginId = options.id ?? 'sample'
  const machineId = options.machineId ?? 'machine-a'
  const rigged = rig()
  const state = seed(pluginId)
  const online = new Set<string>([machineId])
  const sessions: RigSessions = { requests: [], delivered: [], outcome: 'starts', offlineMachines: new Set(['srv']) }
  const parts = newParts({ pluginId, state, online, sessions })
  const actions = new Map<string, PluginActionHandler>()
  const agentHandlers = new Map<string, (machineId: string, payload: unknown) => void>()
  const agentSends: PluginRig['agentSends'] = []
  const box: Box = { hooks: undefined, buttons: [] }
  const handle = buildHandle(parts, box, actions, { handlers: agentHandlers, sends: agentSends, online })
  return {
    ctx: { ...rigged.ctx, plugin: handle },
    handle,
    rigged,
    pluginId,
    conversations: parts.conversations,
    messages: parts.messages,
    posts: parts.posts,
    edits: parts.edits,
    deletes: parts.deletes,
    actions,
    get hooks() {
      return box.hooks
    },
    agentHandlers,
    agentSends,
    get buttons() {
      return box.buttons
    },
    online,
    sessions,
    async invoke(kind, payload, plugin = pluginId) {
      const found = plugin === pluginId ? actions.get(kind) : undefined
      if (found === undefined) return refuse('not_supported')
      try {
        return await found(payload)
      } catch {
        return GENERIC_FAILURE
      }
    },
    agentSays(from, kind, payload) {
      try {
        agentHandlers.get(kind)?.(from, payload)
      } catch {
        return
      }
    },
    controlConversationId: state.control,
    foreign: state.foreign,
  }
}

function checked(pluginId: string, entries: PluginDashboardEntry[]): PluginDashboardButton[] {
  if (!PLUGIN_NAME.test(pluginId)) throw new Error(`invalid plugin id ${pluginId}`)
  if (entries.length > PLUGIN_DASHBOARD_BUTTONS_MAX) throw new Error(`a plugin may set at most ${String(PLUGIN_DASHBOARD_BUTTONS_MAX)} dashboard buttons`)
  for (const entry of entries) {
    if (entry.action.type !== 'plugin.action' || entry.action.plugin !== pluginId)
      throw new Error('a dashboard button may only fire an action of its own plugin')
  }
  return entries.map((entry) => ({ plugin: pluginId, ...entry }))
}

function seed(pluginId: string) {
  const conversations = new Map<Ulid, Conversation>()
  const messages = new Map<Ulid, Message>()
  const control = ulid(1)
  const session = ulid(2)
  const other = ulid(3)
  conversations.set(control, conversationOf(control, { kind: 'control' }))
  conversations.set(session, conversationOf(session, { kind: 'session' }))
  conversations.set(other, conversationOf(other, { kind: 'plugin', plugin: `${pluginId}-other` }))
  const sessionMessage = messageOf(ulid(4), session, { kind: 'system' })
  const otherMessage = messageOf(ulid(5), other, { kind: 'plugin', plugin: `${pluginId}-other` })
  messages.set(sessionMessage.id, sessionMessage)
  messages.set(otherMessage.id, otherMessage)
  return {
    conversations,
    messages,
    control,
    foreign: { sessionConversationId: session, otherPluginConversationId: other, sessionMessageId: sessionMessage.id, otherPluginMessageId: otherMessage.id },
  }
}
