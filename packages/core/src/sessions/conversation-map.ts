import type { TitleSource } from '@scherff/protocol'
import type { Conversation, Ulid } from '@scherff/sdk'
import type { ConversationPatch } from '../store/conversations'
import type { Records } from '../bus/records'
import type { Store } from '../store/store'

export interface ConversationTarget {
  machineId: string
  tag: string
  sessionId?: string
  cwd: string
  provider: string
  title: string
  source: TitleSource
}

export class ConversationMap {
  constructor(
    private readonly store: Store,
    private readonly records: Records,
  ) {}

  async resolve(target: ConversationTarget, create: boolean): Promise<Conversation | undefined> {
    const { conversations } = this.store
    const bySession = target.sessionId === undefined ? undefined : await conversations.findBySession(target.machineId, target.sessionId)
    const tagged = await conversations.findByTag(target.machineId, target.tag)
    const found = bySession ?? tagged
    const conversation =
      found ??
      (create
        ? await this.records.openConversation({
            kind: 'session',
            title: target.title,
            titleSource: target.source,
            machineId: target.machineId,
            cwd: target.cwd,
            provider: target.provider,
            ...(target.sessionId === undefined ? {} : { sessionId: target.sessionId }),
          })
        : undefined)
    if (conversation === undefined) return undefined
    await conversations.bindTag(target.machineId, target.tag, conversation.id)
    if (found === undefined) return conversation
    const patch = this.patchFor(found, target, create, tagged === undefined || tagged.id === found.id)
    return Object.keys(patch).length === 0 ? found : ((await this.records.updateConversation(found.id, patch)) ?? found)
  }

  async adopt(conversationId: Ulid, target: Pick<ConversationTarget, 'machineId' | 'tag' | 'cwd' | 'provider'>): Promise<void> {
    const found = await this.store.conversations.get(conversationId)
    if (found?.kind !== 'plugin') return
    const { machineId, tag, cwd, provider } = target
    await this.store.conversations.bindTag(machineId, tag, conversationId)
    await this.records.updateConversation(conversationId, { kind: 'session', titleSource: 'name', machineId, cwd, provider })
  }

  async move(sessionId: string, from: string, to: string, cwd: string): Promise<Conversation | undefined> {
    const found = await this.store.conversations.findBySession(from, sessionId)
    if (found === undefined) return undefined
    if (from === to && found.cwd === cwd) return found
    return (await this.records.updateConversation(found.id, { machineId: to, cwd })) ?? found
  }

  private patchFor(found: Conversation, target: ConversationTarget, live: boolean, ownTag: boolean): ConversationPatch {
    const patch: ConversationPatch = {}
    if (target.sessionId !== undefined && found.sessionId !== target.sessionId) patch.sessionId = target.sessionId
    if (found.cwd !== target.cwd) patch.cwd = target.cwd
    if (ownTag && (found.titleSource ?? 'folder') === 'folder' && (found.title !== target.title || found.titleSource !== target.source)) {
      patch.title = target.title
      patch.titleSource = target.source
    }
    if (live && found.status === 'closed') patch.status = 'open'
    return patch
  }
}
