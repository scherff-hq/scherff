import type { Action, ActionButton, Author, Block, Conversation, LabelRef, Message, Ulid } from '@scherff/sdk'
import type { ConversationPatch } from '../store/conversations'
import type { MessagePatch } from '../store/messages'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import { newUlid } from '../util/ulid'
import type { EventBus } from './event-bus'

export type NewConversation = Omit<Conversation, 'id' | 'status' | 'createdAt' | 'updatedAt'>

export interface NewMessage {
  conversationId: Ulid
  author: Author
  blocks: Block[]
  actions?: ActionButton[][]
  notify?: boolean
  replyTo?: Ulid
  origin?: string
  delivery?: Message['delivery']
}

export interface Records {
  openConversation(input: NewConversation): Promise<Conversation>
  updateConversation(id: Ulid, patch: ConversationPatch): Promise<Conversation | undefined>
  closeConversation(id: Ulid): Promise<Conversation | undefined>
  reopenConversation(id: Ulid): Promise<Conversation | undefined>
  createMessage(input: NewMessage): Promise<Message>
  updateMessage(id: Ulid, patch: MessagePatch): Promise<Message | undefined>
  deleteMessage(id: Ulid): Promise<Message | undefined>
  markAnswered(conversationId: Ulid): Promise<void>
  markRead(conversationId: Ulid, messageId: Ulid): Promise<void>
  markReadMany(marks: { conversationId: Ulid; messageId: Ulid }[]): Promise<void>
  button(action: Action, label: LabelRef): ActionButton
}

export interface RecordsOptions {
  store: Store
  bus: EventBus
  clock: Clock
}

function messageOf(input: NewMessage, now: number): Message {
  return {
    id: newUlid(now),
    conversationId: input.conversationId,
    author: input.author,
    blocks: input.blocks,
    actions: input.actions ?? [],
    notify: input.notify ?? false,
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
    ...(input.origin === undefined ? {} : { origin: input.origin }),
    ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
    createdAt: now,
  }
}

export function createRecords({ store, bus, clock }: RecordsOptions): Records {
  const changed = async (id: Ulid, patch: ConversationPatch, type: 'conversation.updated' | 'conversation.closed' | 'conversation.reopened') => {
    const conversation = await store.conversations.update(id, { ...patch, updatedAt: clock.now() })
    if (conversation !== undefined) await bus.publish({ type, conversation })
    return conversation
  }
  return {
    async openConversation(input) {
      const now = clock.now()
      const conversation: Conversation = { ...input, id: newUlid(now), status: 'open', createdAt: now, updatedAt: now }
      await store.conversations.create(conversation)
      await bus.publish({ type: 'conversation.opened', conversation })
      return conversation
    },
    updateConversation: (id, patch) => changed(id, patch, 'conversation.updated'),
    closeConversation: (id) => changed(id, { status: 'closed' }, 'conversation.closed'),
    reopenConversation: (id) => changed(id, { status: 'open' }, 'conversation.reopened'),
    async createMessage(input) {
      const message = messageOf(input, clock.now())
      await store.messages.create(message)
      await bus.publish({ type: 'message.created', message })
      return message
    },
    async updateMessage(id, patch) {
      const message = await store.messages.update(id, patch)
      if (message !== undefined) await bus.publish({ type: 'message.updated', message })
      return message
    },
    async deleteMessage(id) {
      const message = await store.messages.update(id, { deletedAt: clock.now() })
      if (message !== undefined) await bus.publish({ type: 'message.deleted', id, conversationId: message.conversationId })
      return message
    },
    async markAnswered(conversationId) {
      for (const marked of await store.messages.markAnswered(conversationId)) {
        const message = await store.messages.get(marked.id)
        if (message !== undefined && message.deletedAt === undefined) await bus.publish({ type: 'message.updated', message })
      }
    },
    async markRead(conversationId, messageId) {
      if (await store.settings.setReadUpTo(conversationId, messageId)) await bus.publish({ type: 'conversation.read', conversationId, messageId })
    },
    async markReadMany(marks) {
      const moved = await store.settings.setReadUpToMany(marks)
      for (const mark of moved) await bus.publish({ type: 'conversation.read', conversationId: mark.conversationId, messageId: mark.messageId })
    },
    button: (action, label) => ({ id: newUlid(clock.now()), action, label }),
  }
}
