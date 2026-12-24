import { isFinishedChatAnswer, isUnfinishedChatAnswer } from '@scherff/sdk'
import type { AdapterContext, Conversation, CoreEvent, Message, ReadStateEntry } from '@scherff/sdk'
import { previewOf } from '@scherff/client'
import type { Folder, Notification, Placement, SocketFrame } from '@scherff/client/schemas'
import { notificationSchema } from '@scherff/client/schemas'
import type { Folders } from '../prefs/folders'
import type { Placements } from '../prefs/placements'
import type { PrefsStore } from '../prefs/prefs'

const PREFIX = 'notification:'
const CURSOR_KEY = 'notification-cursor'
const WANTED_PAGE = 50
const READ_KEPT_MS = 24 * 60 * 60 * 1000
const PRUNE_EVERY_MS = 60 * 60 * 1000
const PRUNE_BATCH = 50

export interface Notifier {
  list(): Promise<Notification[]>
  stillWanted(notification: Notification): Promise<boolean>
  start(): Promise<void>
  stop(): void
}

export interface NotifierDeps {
  ctx: AdapterContext
  folders: Folders
  placements: Placements
  prefs: PrefsStore
  retentionMs: number
  push: (frame: SocketFrame) => void
  onCreated?: ((notification: Notification) => void) | undefined
  now?: () => number
}

function silencedIn(all: Folder[], folderId: string | null): boolean {
  const byId = new Map(all.map((folder) => [folder.id, folder]))
  const seen = new Set<string>()
  for (let cursor = folderId; cursor !== null && !seen.has(cursor);) {
    seen.add(cursor)
    const folder = byId.get(cursor)
    if (folder === undefined) return false
    if (folder.muted === true || folder.hidden === true) return true
    cursor = folder.parentId
  }
  return false
}

function urgent(message: Message): boolean {
  return message.notify || message.actions.some((row) => row.length > 0)
}

async function listAll(ctx: AdapterContext): Promise<Notification[]> {
  const found: Notification[] = []
  for (const entry of await ctx.kv.list(PREFIX)) {
    const parsed = notificationSchema.safeParse(entry.value)
    if (parsed.success) found.push(parsed.data)
  }
  return found.sort((a, b) => a.id.localeCompare(b.id))
}

async function prune(ctx: AdapterContext, now: number, retentionMs: number): Promise<void> {
  const readUpTo = new Map((await ctx.readState()).map((entry) => [entry.conversationId, entry.readUpTo ?? '']))
  const stale = (await listAll(ctx)).filter((item) => {
    const read = item.messageId <= (readUpTo.get(item.conversationId) ?? '')
    return item.createdAt < now - (read ? Math.min(READ_KEPT_MS, retentionMs) : retentionMs)
  })
  for (let at = 0; at < stale.length; at += PRUNE_BATCH)
    await Promise.all(stale.slice(at, at + PRUNE_BATCH).map((item) => ctx.kv.delete(`${PREFIX}${item.id}`)))
}

async function unreadMessages(ctx: AdapterContext, entry: ReadStateEntry): Promise<Message[]> {
  const found: Message[] = []
  let beforeId: string | undefined
  while (found.filter((message) => message.author.kind !== 'user' && message.deletedAt === undefined).length < entry.unread) {
    const page = await ctx.messages(entry.conversationId, { ...(beforeId === undefined ? {} : { beforeId }), limit: entry.unread })
    const fresh = page.filter((message) => entry.readUpTo === undefined || message.id > entry.readUpTo)
    found.push(...fresh)
    const oldest = page.at(0)
    if (oldest === undefined || fresh.length < page.length) break
    beforeId = oldest.id
  }
  return found.sort((a, b) => a.id.localeCompare(b.id))
}

function answers(message: Message): boolean {
  return message.author.kind !== 'user' && message.deletedAt === undefined && !isUnfinishedChatAnswer(message)
}

interface Surroundings {
  conversations: Map<string, Conversation>
  placements: Map<string, Placement>
  folders: Folder[]
  locale: AdapterContext['locale']
}

async function surroundings({ ctx, folders, placements, prefs }: NotifierDeps): Promise<Surroundings> {
  const [conversations, placed, all, { locale }] = await Promise.all([ctx.conversations(), placements.all(), folders.list(), prefs.get()])
  return {
    conversations: new Map(conversations.map((item) => [item.id, item])),
    placements: new Map(placed.map((item) => [item.conversationId, item])),
    folders: all,
    locale: locale ?? ctx.locale,
  }
}

function build(around: Surroundings, message: Message): Notification | undefined {
  if (!answers(message)) return undefined
  const conversation = around.conversations.get(message.conversationId)
  if (conversation === undefined) return undefined
  const control = conversation.kind === 'control'
  if (control && !urgent(message)) return undefined
  const folderId = control ? null : (around.placements.get(conversation.id)?.folderId ?? null)
  if (!control && silencedIn(around.folders, folderId)) return undefined
  return {
    id: message.id,
    kind: control ? 'control_urgent' : 'reply',
    conversationId: conversation.id,
    folderId,
    messageId: message.id,
    title: conversation.title,
    preview: previewOf(message, around.locale),
    createdAt: message.createdAt,
  }
}

async function unreadNotifications(deps: NotifierDeps, readState: ReadStateEntry[], since: number): Promise<Notification[]> {
  const found: Notification[] = []
  const around = await surroundings(deps)
  for (const entry of readState) {
    if (entry.unread === 0) continue
    for (const message of await unreadMessages(deps.ctx, entry)) {
      const notification = message.createdAt < since ? undefined : build(around, message)
      if (notification !== undefined) found.push(notification)
    }
  }
  return found
}

async function listUnread(deps: NotifierDeps, since: number): Promise<Notification[]> {
  const readState = await deps.ctx.readState()
  const readUpTo = new Map(readState.map((entry) => [entry.conversationId, entry.readUpTo ?? '']))
  const unread = (await listAll(deps.ctx)).filter((item) => item.messageId > (readUpTo.get(item.conversationId) ?? ''))
  const merged = new Map(unread.map((item) => [item.id, item]))
  for (const item of await unreadNotifications(deps, readState, since)) if (!merged.has(item.id)) merged.set(item.id, item)
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export function createNotifier(deps: NotifierDeps): Notifier {
  const { ctx, retentionMs, push, onCreated } = deps
  const now = deps.now ?? Date.now
  const run = { stopped: false, prunedAt: 0, unsubscribe: undefined as (() => void) | undefined, queue: Promise.resolve() }

  const halted = (): boolean => run.stopped

  async function tidy(): Promise<void> {
    run.prunedAt = now()
    await prune(ctx, run.prunedAt, retentionMs)
  }

  async function stillWanted(notification: Notification): Promise<boolean> {
    const page = await ctx.messages(notification.conversationId, { limit: WANTED_PAGE })
    const message = page.find((item) => item.id === notification.messageId)
    if (message?.deletedAt !== undefined) return false
    if (notification.kind === 'control_urgent') return true
    const folderId = (await deps.placements.all()).find((item) => item.conversationId === notification.conversationId)?.folderId ?? null
    return !silencedIn(await deps.folders.list(), folderId)
  }

  async function created(message: Message): Promise<void> {
    if (!answers(message)) return
    if ((await ctx.kv.get(`${PREFIX}${message.id}`)) !== undefined) return
    const notification = build(await surroundings(deps), message)
    if (notification === undefined) return
    await ctx.kv.put(`${PREFIX}${notification.id}`, notification)
    if (now() - run.prunedAt >= PRUNE_EVERY_MS) await tidy()
    push({ kind: 'notification', notification })
    onCreated?.(notification)
  }

  async function handle(event: CoreEvent): Promise<void> {
    if (event.type === 'message.created' || (event.type === 'message.updated' && isFinishedChatAnswer(event.message))) await created(event.message)
    if (event.type !== 'resync') await ctx.kv.put(CURSOR_KEY, { seq: event.seq })
  }

  return {
    list: () => listUnread(deps, now() - retentionMs),
    stillWanted,
    async start() {
      run.stopped = false
      await tidy()
      const saved = (await ctx.kv.get(CURSOR_KEY)) as { seq?: unknown } | undefined
      const since = typeof saved?.seq === 'number' ? saved.seq : await ctx.lastSeq()
      if (halted()) return
      run.unsubscribe = ctx.subscribe(since, (event) => {
        run.queue = run.queue
          .then(() => handle(event))
          .catch((error: unknown) => {
            ctx.log({ level: 'error', message: 'notification failed', data: { error: String(error) } })
          })
        return run.queue
      })
    },
    stop() {
      run.stopped = true
      run.unsubscribe?.()
      run.unsubscribe = undefined
    },
  }
}
