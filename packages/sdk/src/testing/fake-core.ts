import type { AdapterContext } from '../adapter'
import type { TerminalInput } from '../actions'
import type { DashboardState } from '../dashboard'
import type { CoreEvent } from '../events'
import type { Ulid } from '../ids'
import type { Intent, IntentResult } from '../intents'
import type { Conversation, Message } from '../model'
import type { FileContent, ReadStateEntry, TermOpened } from '../adapter'
import { rig } from './rig'
import type { Rig } from './rig'
import { emptyDashboard, ulid } from './samples'

export type NewEvent = CoreEvent extends infer E ? (E extends unknown ? Omit<E, 'seq' | 'at'> : never) : never

export interface TermCalls {
  opened: Ulid[]
  inputs: { streamId: Ulid; input: TerminalInput }[]
  closed: Ulid[]
}

export interface FakeCore {
  rigged: Rig
  ctx: AdapterContext
  log: CoreEvent[]
  floor: number
  conversations: Conversation[]
  messages: Message[]
  readState: ReadStateEntry[]
  dashboard: DashboardState
  files: Map<Ulid, FileContent>
  posters: Map<Ulid, Uint8Array>
  sent: Intent[]
  reply: (intent: Intent) => IntentResult
  pastSessions: { sessionId: string; cwd: string; title: string; mtime: number }[]
  pastCalls: unknown[][]
  term: TermCalls
  termOpen: () => TermOpened | Extract<IntentResult, { ok: false }>
  subscribers: Set<(event: CoreEvent) => void>
  emit(event: NewEvent): CoreEvent
}

export function fakeCore(): FakeCore {
  const rigged = rig()
  const subscribers = new Set<(event: CoreEvent) => void>()
  const core: FakeCore = {
    rigged,
    ctx: rigged.ctx,
    log: [],
    floor: 0,
    conversations: [],
    messages: [],
    readState: [],
    dashboard: emptyDashboard,
    files: new Map(),
    posters: new Map(),
    sent: [],
    reply: () => ({ ok: true }),
    pastSessions: [],
    pastCalls: [],
    term: { opened: [], inputs: [], closed: [] },
    termOpen: () => ({ streamId: ulid(900), cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: '' }),
    subscribers,
    emit(event) {
      const transient = event.type.startsWith('term.')
      const seq = transient ? (core.log.at(-1)?.seq ?? core.floor) : (core.log.at(-1)?.seq ?? core.floor) + 1
      const full = { ...event, seq, at: 1 }
      if (!transient) core.log.push(full)
      for (const handler of [...subscribers]) handler(full)
      return full
    },
  }
  wire(core)
  return core
}

function wire(core: FakeCore): void {
  const { ctx, subscribers } = core
  ctx.subscribe = (since, handler) => {
    let cursor = since
    const deliver = (event: CoreEvent): void => {
      void handler(event)
    }
    queueMicrotask(() => {
      if (cursor < core.floor) {
        cursor = core.floor
        deliver({ type: 'resync', seq: core.floor, at: 1 })
      }
      for (const event of core.log) if (event.seq > cursor) deliver(event)
      subscribers.add(deliver)
    })
    return () => void subscribers.delete(deliver)
  }
  ctx.send = (intent) => {
    core.sent.push(intent)
    return Promise.resolve(core.reply(intent))
  }
  ctx.conversations = () => Promise.resolve(core.conversations)
  ctx.messages = (conversationId, page) => {
    const all = core.messages.filter((m) => m.conversationId === conversationId && (page?.beforeId === undefined || m.id < page.beforeId))
    return Promise.resolve(all.slice(-(page?.limit ?? 50)))
  }
  ctx.dashboard = () => Promise.resolve(core.dashboard)
  ctx.readState = () => Promise.resolve(core.readState)
  ctx.lastSeq = () => Promise.resolve(core.log.at(-1)?.seq ?? core.floor)
  ctx.pastSessions = (machineId, cwd, limit, provider) => {
    core.pastCalls.push(provider === undefined ? [machineId, cwd, limit] : [machineId, cwd, limit, provider])
    return Promise.resolve(core.pastSessions)
  }
  ctx.files = {
    read: (fileId) => Promise.resolve(core.files.get(fileId)),
    poster: (fileId) => Promise.resolve(core.posters.get(fileId)),
    put: (bytes, name) => {
      const ref = { fileId: ulid(800 + core.files.size), name, size: bytes.byteLength, mime: 'application/octet-stream' }
      core.files.set(ref.fileId, { name, mime: ref.mime, bytes })
      return Promise.resolve(ref)
    },
  }
  ctx.term = {
    open: (conversationId) => {
      core.term.opened.push(conversationId)
      return Promise.resolve(core.termOpen())
    },
    input: (streamId, input) => {
      core.term.inputs.push({ streamId, input })
      return Promise.resolve({ ok: true })
    },
    close: (streamId) => {
      core.term.closed.push(streamId)
      return Promise.resolve()
    },
  }
}
