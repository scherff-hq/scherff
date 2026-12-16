import type { Message } from '@scherff/sdk/browser'
import type { ApiClient } from '../api-client'
import { ApiFailure } from '../api-client'
import type { Shown } from '../dom'
import { notice } from '../format'
import { ui } from '../i18n/ui'
import type { State } from '../state'

export interface Outgoing {
  key: number
  clientKey: string
  conversationId: string
  text: string
  replyTo: string | undefined
  status: 'sending' | 'sent' | 'failed'
  messageId: string | undefined
  after: string
  createdAt: number
  refused?: boolean
}

export interface Outbox {
  send: (conversationId: string, text: string, replyTo: string | undefined) => void
  retry: (key: number) => void
  discard: (key: number) => void
  reconcile: () => void
  of: (conversationId: string) => Outgoing[]
  settledKey: (messageId: string) => number | undefined
  close: () => void
}

export interface OutboxStore {
  load: () => Outgoing[]
  save: (items: Outgoing[]) => void
}

export interface OutboxRetry {
  withinMs: number
  everyMs: number
  schedule: (run: () => void, ms: number) => () => void
}

export interface OutboxEnv {
  state: State
  api: ApiClient
  toast: (text: Shown) => void
  now: () => number
  changed: (own: boolean) => void
  store?: OutboxStore
  retry?: OutboxRetry
  newKey?: () => string
}

function textOf(message: Message): string | undefined {
  const [block] = message.blocks
  return message.blocks.length === 1 && block?.type === 'markdown' ? block.text : undefined
}

function unsettled(items: Outgoing[], messages: (conversationId: string) => Message[], settled: Map<string, number>): Outgoing[] {
  const claimed = new Set<string>()
  return items.filter((item) => {
    if (item.status === 'failed') return true
    const list = messages(item.conversationId)
    if (item.messageId !== undefined) {
      const own = item.messageId
      if (!list.some((message) => message.id === own)) return true
      settled.set(own, item.key)
      return false
    }
    const echo = list.find((message) => message.author.kind === 'user' && message.id > item.after && !claimed.has(message.id) && textOf(message) === item.text)
    if (echo === undefined) return true
    claimed.add(echo.id)
    settled.set(echo.id, item.key)
    return false
  })
}

function offline(error: unknown): boolean {
  return error instanceof ApiFailure && error.status === 0
}

function retrying(env: OutboxEnv, item: Outgoing): boolean {
  return env.retry !== undefined && env.now() - item.createdAt < env.retry.withinMs
}

function retryLater(env: OutboxEnv, item: Outgoing, retry: (key: number) => void): void {
  env.retry?.schedule(() => {
    if (retrying(env, item)) retry(item.key)
    else env.toast(ui('chat.send_failed'))
  }, env.retry.everyMs)
}

async function attempt(env: OutboxEnv, item: Outgoing, later: () => void): Promise<void> {
  item.status = 'sending'
  delete item.refused
  try {
    const result = await env.api.intent({
      type: 'userMessage',
      conversationId: item.conversationId,
      text: item.text,
      clientKey: item.clientKey,
      ...(item.replyTo === undefined ? {} : { replyTo: item.replyTo }),
    })
    if (result.ok) {
      item.status = 'sent'
      item.messageId = result.messageId
    } else {
      item.status = 'failed'
      item.refused = true
      env.toast(notice(env.state.locale, result.code, result.params))
    }
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    item.status = 'failed'
    if (offline(error) && retrying(env, item)) later()
    else env.toast(ui('chat.send_failed'))
  }
}

function queued(env: OutboxEnv, key: number, draft: Pick<Outgoing, 'conversationId' | 'text' | 'replyTo'>, after: string): Outgoing {
  return {
    key,
    clientKey: env.newKey?.() ?? `${env.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    ...draft,
    status: 'sending',
    messageId: undefined,
    after,
    createdAt: env.now(),
  }
}

function closable(env: OutboxEnv): { live: OutboxEnv; close: () => void } {
  let closed = false
  const { store, retry } = env
  const live: OutboxEnv = {
    ...env,
    toast: (text) => {
      if (!closed) env.toast(text)
    },
    changed: (own) => {
      if (!closed) env.changed(own)
    },
    ...(store === undefined
      ? {}
      : {
          store: {
            load: () => store.load(),
            save: (items: Outgoing[]) => {
              if (!closed) store.save(items)
            },
          },
        }),
    ...(retry === undefined
      ? {}
      : {
          retry: {
            ...retry,
            schedule: (run: () => void, ms: number) =>
              retry.schedule(() => {
                if (!closed) run()
              }, ms),
          },
        }),
  }
  return {
    live,
    close: () => {
      closed = true
    },
  }
}

export function createOutbox(given: OutboxEnv): Outbox {
  const { live: env, close } = closable(given)
  const { state } = env
  let items: Outgoing[] = (env.store?.load() ?? []).map((item) => ({ ...item, status: 'failed' }))
  let counter = items.reduce((top, item) => Math.max(top, item.key), 0)
  const settled = new Map<string, number>()

  function messages(conversationId: string): Message[] {
    return state.messages.get(conversationId) ?? []
  }

  function save(): void {
    env.store?.save(items.filter((item) => item.status !== 'sent'))
  }

  function reconcile(): void {
    const before = items.length
    items = unsettled(items, messages, settled)
    if (items.length !== before) save()
  }

  async function deliver(item: Outgoing): Promise<void> {
    await attempt(env, item, () => {
      retryLater(env, item, retry)
    })
    reconcile()
    save()
    env.changed(false)
  }

  function retry(key: number): void {
    const item = items.find((candidate) => candidate.key === key)
    if (item?.status !== 'failed') return
    item.after = messages(item.conversationId).at(-1)?.id ?? ''
    item.messageId = undefined
    item.status = 'sending'
    env.changed(false)
    void deliver(item)
  }

  for (const item of items) if (item.refused !== true && retrying(env, item)) retryLater(env, item, retry)

  return {
    close,
    send(conversationId, text, replyTo) {
      const item = queued(env, (counter += 1), { conversationId, text, replyTo }, messages(conversationId).at(-1)?.id ?? '')
      items.push(item)
      save()
      env.changed(true)
      void deliver(item)
    },
    retry,
    discard(key) {
      items = items.filter((item) => item.key !== key)
      save()
      env.changed(false)
    },
    reconcile,
    settledKey(messageId) {
      const key = settled.get(messageId)
      settled.delete(messageId)
      return key
    },
    of: (conversationId) => items.filter((item) => item.conversationId === conversationId),
  }
}
