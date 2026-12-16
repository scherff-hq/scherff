import { z } from 'zod'
import type { AdapterContext, CoreEvent } from '@scherff/sdk'
import type { Notification } from '@scherff/client/schemas'
import type { FcmSender, PushMessage } from './fcm'
import type { PushTarget, PushTokens } from './tokens'

const PUSHED_PREFIX = 'pushed:'

const pushedSchema = z.object({ messageId: z.string().default('') })

export interface PushDispatcher {
  notified(notification: Notification): void
  start(): Promise<void>
  stop(): void
}

export interface PushDispatcherDeps {
  ctx: AdapterContext
  tokens: PushTokens
  sender: FcmSender
  delayMs: number
  active: () => boolean
  enabled: () => Promise<boolean>
  devices: () => Promise<string[]>
  current: (notification: Notification) => Promise<boolean>
  titleMax: number
  previewMax: number
  list: () => Promise<Notification[]>
  schedule?: (run: () => void, ms: number) => () => void
}

function timeout(run: () => void, ms: number): () => void {
  const handle = setTimeout(run, ms)
  return () => {
    clearTimeout(handle)
  }
}

async function unread(deps: PushDispatcherDeps): Promise<Notification[]> {
  const readUpTo = new Map((await deps.ctx.readState()).map((entry) => [entry.conversationId, entry.readUpTo]))
  return (await deps.list()).filter((item) => (readUpTo.get(item.conversationId) ?? '') < item.messageId)
}

function cut(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}\u2026`
}

async function targetsOf(deps: PushDispatcherDeps): Promise<PushTarget[]> {
  const known = new Set(await deps.devices())
  const found: PushTarget[] = []
  for (const target of await deps.tokens.list()) {
    if (known.has(target.deviceId)) found.push(target)
    else await deps.tokens.unregister(target.deviceId)
  }
  return found
}

async function broadcast(deps: PushDispatcherDeps, targets: PushTarget[], message: PushMessage): Promise<void> {
  await Promise.all(
    targets.map(async (target) => {
      if ((await deps.sender.send(target.token, message)) === 'invalid') await deps.tokens.removeToken(target.token)
    }),
  )
}

async function deliver(deps: PushDispatcherDeps, notification: Notification): Promise<void> {
  if (deps.active() || !(await deps.enabled())) return
  const open = await unread(deps)
  if (!open.some((item) => item.id === notification.id)) return
  if (!(await deps.current(notification))) return
  const targets = await targetsOf(deps)
  if (targets.length === 0) return
  await deps.ctx.kv.put(`${PUSHED_PREFIX}${notification.conversationId}`, { messageId: notification.messageId, at: Date.now() })
  await broadcast(deps, targets, {
    priority: 'high',
    data: {
      type: 'message',
      kind: notification.kind,
      conversationId: notification.conversationId,
      messageId: notification.messageId,
      title: cut(notification.title, deps.titleMax),
      preview: cut(notification.preview, deps.previewMax),
      totalUnread: String(open.length),
    },
  })
}

async function clear(deps: PushDispatcherDeps, conversationId: string, readMessageId: string): Promise<void> {
  const pushed = pushedSchema.safeParse(await deps.ctx.kv.get(`${PUSHED_PREFIX}${conversationId}`))
  if (!pushed.success || readMessageId < pushed.data.messageId) return
  await deps.ctx.kv.delete(`${PUSHED_PREFIX}${conversationId}`)
  await broadcast(deps, await targetsOf(deps), {
    priority: 'normal',
    data: { type: 'clear', conversationId, totalUnread: String((await unread(deps)).length) },
  })
}

export function createPushDispatcher(deps: PushDispatcherDeps): PushDispatcher {
  const { ctx } = deps
  const schedule = deps.schedule ?? timeout
  const waiting = new Map<string, { conversationId: string; cancel: () => void }>()
  const run = { unsubscribe: undefined as (() => void) | undefined, stopped: false, epoch: 0 }
  const lanes = new Map<string, Promise<void>>()

  function serial(conversationId: string, work: () => Promise<void>): Promise<void> {
    const next = (lanes.get(conversationId) ?? Promise.resolve()).then(work).catch(fail)
    lanes.set(conversationId, next)
    void next.then(() => {
      if (lanes.get(conversationId) === next) lanes.delete(conversationId)
    })
    return next
  }

  function fail(error: unknown): void {
    ctx.log({ level: 'error', message: 'push failed', data: { error: String(error) } })
  }

  function drop(conversationId: string, messageId: string): void {
    for (const [id, entry] of [...waiting]) {
      if (entry.conversationId === conversationId && id <= messageId) {
        entry.cancel()
        waiting.delete(id)
      }
    }
  }

  return {
    notified(notification) {
      waiting.get(notification.id)?.cancel()
      const cancel = schedule(() => {
        waiting.delete(notification.id)
        if (!run.stopped) void serial(notification.conversationId, () => deliver(deps, notification))
      }, deps.delayMs)
      waiting.set(notification.id, { conversationId: notification.conversationId, cancel })
    },
    async start() {
      run.stopped = false
      run.epoch += 1
      const epoch = run.epoch
      const from = await ctx.lastSeq()
      if (epoch !== run.epoch) return
      run.unsubscribe = ctx.subscribe(from, (event: CoreEvent) => {
        if (event.type !== 'conversation.read') return undefined
        drop(event.conversationId, event.messageId)
        return serial(event.conversationId, () => clear(deps, event.conversationId, event.messageId))
      })
    },
    stop() {
      run.stopped = true
      run.epoch += 1
      run.unsubscribe?.()
      run.unsubscribe = undefined
      for (const entry of waiting.values()) entry.cancel()
      waiting.clear()
    },
  }
}
