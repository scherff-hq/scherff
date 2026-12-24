import type { Conversation, Locale, Message } from '@scherff/sdk/browser'
import { QUOTA_WAIT_SECONDS_DEFAULT } from './api/limits'
import { patchedBoard } from './api/dashboard-patch'
import { liveOnly } from './api/live-only'
import type { Boot, CoreEvent, DashboardState, DeviceRecord, Folder, Notification, Placement, Prefs, SocketFrame } from './api/schemas'
import { setUiLocale } from './i18n/ui'
import { mapPanes, paneIds } from './panes/tree'
import type { PaneTree } from './panes/tree'

export type TermEvent = Extract<CoreEvent, { type: 'term.data' | 'term.reset' | 'term.end' }>

export interface ReadEntry {
  readUpTo: string | undefined
  unread: number
}

export interface LoginFlow {
  machineId: string
  provider: string
  label: string
  kind: 'account' | 'provider'
  add?: true
  accountId?: string
}

export interface State {
  conversations: Map<string, Conversation>
  messages: Map<string, Message[]>
  lastMessages: Map<string, Message>
  dashboard: DashboardState | undefined
  prefs: Prefs
  folders: Folder[]
  placements: Placement[]
  notifications: Notification[]
  devices: DeviceRecord[] | undefined
  readState: Map<string, ReadEntry>
  current: string | undefined
  panes: PaneTree | undefined
  drafts: Map<string, string>
  login: LoginFlow | undefined
  loginCards: Set<string>
  seq: number
  epoch: number
  quotaWaitMs: number
  link: 'up' | 'down'
  drawing: 'now' | 'held' | 'due'
  locale: Locale
  hubLocale: Locale
  userLocale: Locale | undefined
  listeners: Set<() => void>
  termListeners: Set<(event: TermEvent) => void>
}

export function createState(): State {
  return {
    conversations: new Map(),
    messages: new Map(),
    lastMessages: new Map(),
    dashboard: undefined,
    prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [] },
    folders: [],
    placements: [],
    notifications: [],
    devices: undefined,
    readState: new Map(),
    current: undefined,
    panes: undefined,
    drafts: new Map(),
    login: undefined,
    loginCards: new Set(),
    seq: 0,
    epoch: 0,
    quotaWaitMs: QUOTA_WAIT_SECONDS_DEFAULT * 1000,
    link: 'up',
    drawing: 'now',
    locale: 'en',
    hubLocale: 'en',
    userLocale: undefined,
    listeners: new Set(),
    termListeners: new Set(),
  }
}

export function onTerm(state: State, listener: (event: TermEvent) => void): () => void {
  state.termListeners.add(listener)
  return () => state.termListeners.delete(listener)
}

export function subscribe(state: State, listener: () => void): () => void {
  state.listeners.add(listener)
  return () => state.listeners.delete(listener)
}

function emit(state: State): void {
  if (state.drawing !== 'now') {
    state.drawing = 'due'
    return
  }
  for (const listener of state.listeners) listener()
}

function counts(message: Message): boolean {
  return message.author.kind !== 'user' && message.deletedAt === undefined
}

function pickLocale(state: State): void {
  state.locale = state.prefs.locale ?? state.userLocale ?? state.hubLocale
  setUiLocale(state.locale)
}

export function unreadOf(state: State, conversationId: string): number {
  return state.readState.get(conversationId)?.unread ?? 0
}

function entry(state: State, conversationId: string): ReadEntry {
  const found = state.readState.get(conversationId) ?? { readUpTo: undefined, unread: 0 }
  state.readState.set(conversationId, found)
  return found
}

function insert(list: Message[], message: Message): boolean {
  const at = list.findIndex((item) => item.id === message.id)
  if (at >= 0) {
    list[at] = message
    return false
  }
  list.push(message)
  if (list.length > 1 && (list[list.length - 2]?.id ?? '') > message.id) list.sort((a, b) => (a.id < b.id ? -1 : 1))
  return true
}

export function mergeMessages(state: State, conversationId: string, messages: Message[]): void {
  const list = state.messages.get(conversationId) ?? []
  state.messages.set(conversationId, list)
  for (const message of messages) insert(list, message)
  emit(state)
}

export function applyBoot(state: State, boot: Boot): void {
  state.conversations = new Map(boot.conversations.map((conversation) => [conversation.id, conversation]))
  state.readState = new Map(boot.readState.map((item) => [item.conversationId, { readUpTo: item.readUpTo, unread: item.unread }]))
  state.messages = new Map()
  state.epoch += 1
  state.lastMessages = new Map(boot.lastMessages.map((message) => [message.conversationId, message]))
  state.dashboard = boot.dashboard
  state.prefs = boot.prefs
  state.folders = boot.folders
  state.placements = boot.placements
  state.notifications = boot.notifications
  state.seq = boot.seq
  state.quotaWaitMs = boot.quotaWaitMs
  state.hubLocale = boot.locale
  state.userLocale = boot.user.locale
  pickLocale(state)
  emit(state)
}

function newest(state: State, message: Message): void {
  const known = state.lastMessages.get(message.conversationId)
  if (known === undefined || known.id <= message.id) state.lastMessages.set(message.conversationId, message)
}

export function lastMessageOf(state: State, conversationId: string): Message | undefined {
  const known = state.lastMessages.get(conversationId)
  const tail = state.messages.get(conversationId)?.at(-1)
  return tail !== undefined && (known === undefined || tail.id > known.id) ? tail : known
}

function created(state: State, message: Message): void {
  const list = state.messages.get(message.conversationId) ?? []
  state.messages.set(message.conversationId, list)
  newest(state, message)
  if (insert(list, message) && counts(message)) entry(state, message.conversationId).unread += 1
}

function updated(state: State, message: Message): void {
  const list = state.messages.get(message.conversationId)
  if (list?.some((item) => item.id === message.id) === true) insert(list, message)
  newest(state, message)
}

function removed(state: State, conversationId: string, id: string, deletedAt: number): void {
  const last = state.lastMessages.get(conversationId)
  if (last?.id === id) state.lastMessages.set(conversationId, { ...last, deletedAt: last.deletedAt ?? deletedAt })
  const list = state.messages.get(conversationId)
  const at = list?.findIndex((item) => item.id === id) ?? -1
  const found = list?.[at]
  if (list === undefined || found === undefined) return
  list.splice(at, 1)
  const read = state.readState.get(conversationId)
  if (read !== undefined && counts(found) && (read.readUpTo === undefined || found.id > read.readUpTo)) read.unread = Math.max(0, read.unread - 1)
}

function marked(state: State, conversationId: string, messageId: string): void {
  const read = entry(state, conversationId)
  if (read.readUpTo !== undefined && read.readUpTo >= messageId) return
  read.readUpTo = messageId
  const list = state.messages.get(conversationId) ?? []
  const newestKnown = lastMessageOf(state, conversationId)
  if (newestKnown === undefined || newestKnown.id <= messageId) {
    read.unread = 0
    return
  }
  if (list.length === 0 || (list[0]?.id ?? '') > messageId) return
  read.unread = Math.min(read.unread, list.filter((message) => message.id > messageId && counts(message)).length)
}

export function markReadAhead(state: State, conversationId: string, messageId: string): () => void {
  const before = state.readState.get(conversationId)
  const snapshot = { readUpTo: before?.readUpTo, unread: before?.unread ?? 0 }
  marked(state, conversationId, messageId)
  emit(state)
  return () => {
    const now = state.readState.get(conversationId)
    if (now?.readUpTo !== messageId) return
    now.readUpTo = snapshot.readUpTo
    now.unread = snapshot.unread
    emit(state)
  }
}

export function markManyReadAhead(state: State, marks: { conversationId: string; messageId: string }[]): () => void {
  const snapshots = marks.map((mark) => {
    const before = state.readState.get(mark.conversationId)
    return { ...mark, readUpTo: before?.readUpTo, unread: before?.unread ?? 0 }
  })
  for (const mark of marks) marked(state, mark.conversationId, mark.messageId)
  emit(state)
  return () => {
    for (const snapshot of snapshots) {
      const now = state.readState.get(snapshot.conversationId)
      if (now?.readUpTo !== snapshot.messageId) continue
      now.readUpTo = snapshot.readUpTo
      now.unread = snapshot.unread
    }
    emit(state)
  }
}

export function applyEvent(state: State, event: CoreEvent): void {
  state.seq = Math.max(state.seq, event.seq)
  switch (event.type) {
    case 'conversation.opened':
    case 'conversation.updated':
    case 'conversation.closed':
    case 'conversation.reopened':
      state.conversations.set(event.conversation.id, event.conversation)
      break
    case 'message.created':
      created(state, event.message)
      break
    case 'message.updated':
      updated(state, event.message)
      break
    case 'message.deleted':
      removed(state, event.conversationId, event.id, event.at)
      break
    case 'conversation.read':
      marked(state, event.conversationId, event.messageId)
      break
    case 'dashboard.updated':
      state.dashboard = event.state
      break
    case 'term.data':
    case 'term.reset':
    case 'term.end':
      for (const listener of state.termListeners) listener(event)
      return
    default:
      return
  }
  emit(state)
}

function applyMissed(state: State, events: CoreEvent[]): void {
  state.drawing = 'held'
  try {
    for (const event of events) applyEvent(state, event)
  } finally {
    const due = (state.drawing as State['drawing']) === 'due'
    state.drawing = 'now'
    if (due) emit(state)
  }
}

function received(state: State, notification: Notification): void {
  if (state.notifications.some((item) => item.id === notification.id)) return
  state.notifications = [...state.notifications, notification].sort((a, b) => a.id.localeCompare(b.id))
}

export function applyFrame(state: State, frame: SocketFrame): void {
  if (frame.kind === 'event') {
    applyEvent(state, frame.event)
    return
  }
  if (frame.kind === 'events') {
    applyMissed(state, frame.events)
    return
  }
  if (frame.kind === 'beat') return
  if (frame.kind === 'prefs') {
    state.prefs = frame.prefs
    pickLocale(state)
  } else if (frame.kind === 'dashboard') {
    state.seq = Math.max(state.seq, frame.seq)
    if (state.dashboard !== undefined) state.dashboard = patchedBoard(state.dashboard, frame.patch)
  } else if (frame.kind === 'devices') {
    state.devices = frame.devices
  } else if (frame.kind === 'notification') {
    received(state, frame.notification)
  } else {
    state.folders = frame.folders
    state.placements = frame.placements
  }
  emit(state)
}

export function setLocale(state: State, locale: Locale): void {
  state.prefs = { ...state.prefs, locale }
  pickLocale(state)
  emit(state)
}

export function setNotificationsEnabled(state: State, enabled: boolean): void {
  state.prefs = { ...state.prefs, notificationsEnabled: enabled }
  emit(state)
}

export function isLiveOnly(state: State, folderId: string | null): boolean {
  return liveOnly(state.prefs, folderId, state.folders)
}

export function select(state: State, conversationId: string | undefined): void {
  if (conversationId !== undefined && state.panes !== undefined) {
    const open = paneIds(state.panes)
    const replaced = state.current ?? open[0]
    if (!open.includes(conversationId)) state.panes = mapPanes(state.panes, (id) => (id === replaced ? conversationId : id))
  }
  state.current = conversationId
  emit(state)
}

export function setPanes(state: State, tree: PaneTree | undefined, focus: string | undefined): void {
  state.panes = typeof tree === 'string' ? undefined : tree
  state.current = focus
  emit(state)
}

export function deselect(state: State, conversationId: string): void {
  if (state.current === conversationId) select(state, undefined)
}

export function setDraft(state: State, conversationId: string, text: string): void {
  const had = state.drafts.get(conversationId)
  const next = text.trim() === '' ? undefined : text
  if (next === had) return
  if (next === undefined) state.drafts.delete(conversationId)
  else state.drafts.set(conversationId, next)
  if (state.current !== conversationId) emit(state)
}

export function setLink(state: State, link: State['link']): void {
  if (state.link === link) return
  state.link = link
  emit(state)
}

export function setLogin(state: State, login: LoginFlow | undefined): void {
  state.login = login
  emit(state)
}
