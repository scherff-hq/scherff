import { randomUUID } from 'node:crypto'
import type { AdapterContext, Conversation, CoreEvent, Ulid } from '@scherff/sdk'
import type { Folder, FolderArrangeRequest, FoldersState, Notification, Prefs, SocketFrame } from '@scherff/client/schemas'
import { createNotifier } from '../notifications/notifier'
import { createChains } from '../prefs/chains'
import { createFolders } from '../prefs/folders'
import type { FolderPatch, FolderResult, Folders } from '../prefs/folders'
import { createPlacements } from '../prefs/placements'
import type { Placements } from '../prefs/placements'
import { createPrefs } from '../prefs/prefs'
import type { PrefsPatch, PrefsStore } from '../prefs/prefs'
import { createSerial } from '../prefs/serial'
import type { Serial } from '../prefs/serial'

export interface ClientState {
  prefs(): Promise<Prefs>
  folders(): Promise<FoldersState>
  notifications(): Promise<Notification[]>
  stillWanted(notification: Notification): Promise<boolean>
  setPrefs(patch: PrefsPatch): Promise<Prefs>
  createFolder(name: string, parentId: string | null): Promise<Folder | undefined>
  updateFolder(id: string, patch: FolderPatch): Promise<FolderResult>
  removeFolder(id: string): Promise<boolean>
  arrange(request: FolderArrangeRequest): Promise<'ok' | 'missing' | 'cycle'>
  expectLaunch(folderId: string): Promise<string | undefined>
  forgetLaunch(ref: string): void
  placeLaunch(ref: string, conversationId: Ulid | undefined): Promise<void>
  start(): void
  stop(): void
}

interface Parts {
  folders: Folders
  placements: Placements
  prefs: PrefsStore
  serial: Serial
  push: (frame: SocketFrame) => void
}

async function snapshot(parts: Parts): Promise<FoldersState> {
  return { folders: await parts.folders.list(), placements: await parts.placements.all() }
}

async function pushFolders(parts: Parts): Promise<void> {
  parts.push({ kind: 'folders', ...(await snapshot(parts)) })
}

function folderMethods(parts: Parts): Pick<ClientState, 'createFolder' | 'updateFolder' | 'removeFolder' | 'arrange'> {
  const { folders, placements, prefs, serial, push } = parts
  return {
    createFolder: (name, parentId) =>
      serial(async () => {
        const folder = await folders.create(name, parentId)
        if (folder !== undefined) await pushFolders(parts)
        return folder
      }),
    updateFolder: (id, patch) =>
      serial(async () => {
        const result = await folders.update(id, patch)
        if (result.ok) await pushFolders(parts)
        return result
      }),
    removeFolder: (id) =>
      serial(async () => {
        const removed = await folders.remove(id)
        if (!removed) return false
        push({ kind: 'prefs', prefs: await prefs.forget(id) })
        await pushFolders(parts)
        return true
      }),
    arrange: (request) =>
      serial(async () => {
        const known = new Set((await folders.list()).map((folder) => folder.id))
        if (request.placements.some((item) => item.folderId !== null && !known.has(item.folderId))) return 'missing'
        const updated = await folders.updateMany(request.folders.map(({ id, ...patch }) => ({ id, patch })))
        if (!updated.ok) return updated.code
        for (const item of request.placements) {
          if (item.folderId === null) await placements.clear(item.conversationId)
          else await placements.place(item.conversationId, item.folderId, item.order)
        }
        await pushFolders(parts)
        return 'ok'
      }),
  }
}

function launchPlacement(parts: Parts): {
  expect(folderId: string): Promise<string | undefined>
  forget(ref: string): void
  place(ref: string, conversationId: Ulid | undefined): Promise<void>
} {
  const { folders, placements, serial } = parts
  const pending = new Map<string, string>()
  return {
    async expect(folderId) {
      if (!(await folders.list()).some((folder) => folder.id === folderId)) return undefined
      const ref = randomUUID()
      pending.set(ref, folderId)
      return ref
    },
    forget(ref) {
      pending.delete(ref)
    },
    async place(ref, conversationId) {
      const folderId = pending.get(ref)
      if (folderId === undefined) return
      pending.delete(ref)
      if (conversationId === undefined) return
      await serial(async () => {
        if (!(await folders.list()).some((folder) => folder.id === folderId)) return
        await placements.place(conversationId, folderId, await placements.top(folderId))
        await pushFolders(parts)
      })
    },
  }
}

const PLACED_KEY = 'placements.cursor'

function followPlacements(ctx: AdapterContext, handle: (event: CoreEvent) => Promise<boolean>): { start(): void; stop(): void } {
  const run = { epoch: 0, unsubscribe: undefined as (() => void) | undefined }
  const failed = (error: unknown): void => {
    ctx.log({ level: 'error', message: 'placement failed', data: { error: String(error) } })
  }
  async function follow(epoch: number): Promise<void> {
    const saved = (await ctx.kv.get(PLACED_KEY)) as { seq?: unknown } | undefined
    const since = typeof saved?.seq === 'number' ? saved.seq : await ctx.lastSeq()
    if (epoch !== run.epoch) return
    run.unsubscribe = ctx.subscribe(since, async (event) => {
      try {
        if (await handle(event)) await ctx.kv.put(PLACED_KEY, { seq: event.seq })
      } catch (error) {
        failed(error)
      }
    })
  }
  return {
    start() {
      run.epoch += 1
      follow(run.epoch).catch(failed)
    },
    stop() {
      run.epoch += 1
      run.unsubscribe?.()
      run.unsubscribe = undefined
    },
  }
}

export type NotificationSink = (notification: Notification) => void

export function createClientState(ctx: AdapterContext, push: (frame: SocketFrame) => void, retentionMs: number, onNotify?: NotificationSink): ClientState {
  const placements = createPlacements(ctx.kv)
  const folders = createFolders(ctx.kv, placements)
  const prefs = createPrefs(ctx.kv)
  const serial = createSerial()
  const parts: Parts = { folders, placements, prefs, serial, push }
  const chains = createChains({
    kv: ctx.kv,
    folders,
    placements,
    serial,
    lookup: async (id) => (await ctx.conversations()).find((conversation) => conversation.id === id),
  })
  const launches = launchPlacement(parts)
  const notifier = createNotifier({ ctx, folders, placements, prefs, retentionMs, push, onCreated: onNotify })
  const follower = followPlacements(ctx, async (event) => {
    if (event.type === 'session.launched') await launches.place(event.ref, event.conversationId)
    else if (event.type === 'conversation.opened' || event.type === 'conversation.updated') await chain(event.conversation)
    else return false
    return true
  })

  async function chain(conversation: Conversation): Promise<void> {
    if (await chains.onConversation(conversation)) await pushFolders(parts)
  }

  return {
    prefs: () => prefs.get(),
    folders: () => snapshot(parts),
    notifications: () => notifier.list(),
    stillWanted: (notification) => notifier.stillWanted(notification),
    setPrefs: (patch) =>
      serial(async () => {
        const known = new Set((await folders.list()).map((folder) => folder.id))
        const kept = Object.entries(patch.liveOnlyFolders ?? {}).filter(([id, value]) => value === null || known.has(id))
        const next = await prefs.set({ ...patch, ...(patch.liveOnlyFolders === undefined ? {} : { liveOnlyFolders: Object.fromEntries(kept) }) })
        push({ kind: 'prefs', prefs: next })
        return next
      }),
    ...folderMethods(parts),
    expectLaunch: (folderId) => launches.expect(folderId),
    forgetLaunch: (ref) => {
      launches.forget(ref)
    },
    placeLaunch: (ref, conversationId) => launches.place(ref, conversationId),
    start() {
      notifier.start().catch((error: unknown) => {
        ctx.log({ level: 'error', message: 'notifications failed to start', data: { error: String(error) } })
      })
      follower.start()
    },
    stop() {
      notifier.stop()
      follower.stop()
    },
  }
}
