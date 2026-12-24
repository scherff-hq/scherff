import { CHAT_PLUGIN, t } from '@scherff/sdk'
import type { ChatPanel, Conversation, FileRef, IntentResult, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import { loadConnections } from '../connections/connection-store'
import { OK, refuse } from '../input/common'
import { answerOnce } from './answer'
import { attachmentOf } from './attachments'
import { chatFailure } from './deps'
import type { ChatDeps } from './deps'
import { ModelCatalog } from './models'
import { recover } from './recover'
import { Chat, loadChat } from './state'

const TITLE_MAX = 60

function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0] ?? ''
  return Array.from(line).slice(0, TITLE_MAX).join('').trim()
}

export class Chats {
  readonly catalog: ModelCatalog
  private readonly held = new Map<Ulid, Chat>()
  private stopped = false

  constructor(readonly deps: ChatDeps) {
    this.catalog = new ModelCatalog(deps)
  }

  async load(): Promise<void> {
    for (const conversation of await this.deps.store.conversations.list()) {
      if (conversation.kind !== 'plugin' || conversation.plugin !== CHAT_PLUGIN || conversation.status !== 'open') continue
      const chat = await loadChat(this.deps.store.settings, conversation.id)
      if (chat === undefined) continue
      await recover(this.deps, chat)
      this.held.set(chat.id, chat)
    }
    this.catalog.refresh()
    this.refresh()
  }

  async stop(): Promise<void> {
    this.stopped = true
    const chats = [...this.held.values()]
    for (const chat of chats) chat.abort?.abort()
    await Promise.all([...chats.map((chat) => chat.running), this.catalog.stop()])
    this.held.clear()
  }

  async panel(): Promise<ChatPanel> {
    const conversations = [...this.held.values()].map(({ id, state, running }) => ({
      conversationId: id,
      connectionId: state.connectionId,
      model: state.model,
      answering: running !== undefined,
    }))
    return { connections: await this.catalog.panel(), conversations }
  }

  find(conversationId: Ulid): Chat | undefined {
    return this.held.get(conversationId)
  }

  async start(connectionId: string, model: string, name: string | undefined): Promise<IntentResult> {
    if (!(await this.connected(connectionId))) return refuse('connection_unknown')
    const named = name !== undefined && name !== ''
    const title = named ? name : t(this.deps.locale, 'chat_new')
    const { id } = await this.deps.records.openConversation({ kind: 'plugin', title, plugin: CHAT_PLUGIN })
    const chat = new Chat(id, this.deps.store.settings, { connectionId, model, named, after: {} })
    await chat.save()
    this.held.set(id, chat)
    this.refresh()
    return { ok: true, conversationId: id }
  }

  async choose(chat: Chat, connectionId: string, model: string): Promise<IntentResult> {
    if (!(await this.connected(connectionId))) return refuse('connection_unknown')
    Object.assign(chat.state, { connectionId, model })
    await chat.save()
    this.refresh()
    return OK
  }

  halt(chat: Chat): IntentResult {
    if (chat.running === undefined) return refuse('action_stale')
    chat.abort?.abort()
    return OK
  }

  retry(chat: Chat): IntentResult {
    if (chat.running !== undefined || chat.moving) return refuse('session_busy')
    if (chat.state.failed === undefined) return refuse('action_stale')
    delete chat.state.asked
    this.kick(chat)
    return OK
  }

  async close(chat: Chat): Promise<IntentResult> {
    if (chat.moving) return refuse('session_busy')
    chat.wanted = false
    chat.abort?.abort()
    await chat.running
    await this.release(chat)
    await this.deps.records.closeConversation(chat.id)
    return OK
  }

  async release(chat: Chat): Promise<void> {
    this.held.delete(chat.id)
    await chat.forget()
    this.refresh()
  }

  async said(conversation: Conversation, title: string): Promise<void> {
    const chat = this.held.get(conversation.id)
    if (chat === undefined) return
    if (!chat.state.named && titleFrom(title) !== '') {
      chat.state.named = true
      await this.deps.records.updateConversation(chat.id, { title: titleFrom(title), updatedAt: this.deps.clock.now() })
      await chat.save()
    }
    if (chat.moving) await this.note(chat.id, 'chat_moving')
    this.kick(chat)
  }

  async sent(conversation: Conversation, file: FileRef, caption: string | undefined): Promise<void> {
    if (this.held.get(conversation.id) === undefined) return
    const attachment = await attachmentOf(this.deps.store.files, { type: 'file', ...file })
    if (attachment.kind === 'refused') await this.note(conversation.id, attachment.code, { name: file.name })
    await this.said(conversation, caption ?? file.name)
  }

  kick(chat: Chat): void {
    chat.wanted = true
    if (chat.running !== undefined || chat.moving || this.stopped) return
    chat.running = this.answer(chat).catch(chatFailure(this.deps))
    this.refresh()
  }

  refresh(): void {
    this.deps.dashboard.schedule()
  }

  private async answer(chat: Chat): Promise<void> {
    const run = { deps: this.deps, catalog: this.catalog, chat, stopping: () => this.stopped }
    try {
      while (chat.wanted && !chat.moving && !this.stopped) {
        chat.wanted = false
        chat.abort = new AbortController()
        await answerOnce({ ...run, signal: chat.abort.signal })
      }
    } finally {
      chat.running = undefined
      this.refresh()
    }
  }

  private async connected(connectionId: string): Promise<boolean> {
    const list = await loadConnections(this.deps.store.settings)
    return list?.some((c) => c.id === connectionId) === true
  }

  private async note(conversationId: Ulid, code: NoticeCode, params?: NoticeParams): Promise<void> {
    const blocks = [{ type: 'markdown' as const, text: t(this.deps.locale, code, params) }]
    await this.deps.records.createMessage({ conversationId, author: { kind: 'system' }, blocks, notify: false })
  }
}
