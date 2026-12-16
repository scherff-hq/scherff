import type { ActionButton, Block, Message, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import type { Records } from '../bus/records'
import type { Store } from '../store/store'

export interface ChatOptions {
  actions?: ActionButton[][]
  notify?: boolean
}

export function noticeBlock(code: NoticeCode, params?: NoticeParams): Block {
  return params === undefined ? { type: 'notice', code } : { type: 'notice', code, params }
}

export class ControlChat {
  private opened: Promise<Ulid> | undefined

  constructor(
    private readonly store: Store,
    private readonly records: Records,
  ) {}

  conversationId(): Promise<Ulid> {
    this.opened ??= this.open().catch((e: unknown) => {
      this.opened = undefined
      throw e
    })
    return this.opened
  }

  async say(blocks: Block[], options: ChatOptions = {}): Promise<Message> {
    return this.records.createMessage({
      conversationId: await this.conversationId(),
      author: { kind: 'system' },
      blocks,
      ...(options.actions === undefined ? {} : { actions: options.actions }),
      notify: options.notify ?? false,
    })
  }

  notice(code: NoticeCode, params?: NoticeParams, options: ChatOptions = {}): Promise<Message> {
    return this.say([noticeBlock(code, params)], options)
  }

  private async open(): Promise<Ulid> {
    const existing = (await this.store.conversations.list()).find((c) => c.kind === 'control')
    if (existing !== undefined) return existing.id
    return (await this.records.openConversation({ kind: 'control', title: 'control' })).id
  }
}
