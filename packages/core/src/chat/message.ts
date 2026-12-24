import { CHAT_PLUGIN, t } from '@scherff/sdk'
import type { ActionButton, Block, Message, Ulid } from '@scherff/sdk'
import { chatFailure } from './deps'
import type { ChatDeps } from './deps'

const EDIT_EVERY_MS = 2000

export const markdown = (text: string): Block => ({ type: 'markdown', text })

export function retryRow(deps: ChatDeps, conversationId: Ulid): ActionButton[] {
  const action = { type: 'plugin.action' as const, plugin: CHAT_PLUGIN, kind: 'retry', payload: { conversationId } }
  return [deps.records.button(action, { text: t(deps.locale, 'button_retry') })]
}

export function createAnswer(deps: ChatDeps, conversationId: Ulid, blocks: Block[], extra: { notify: boolean; actions?: ActionButton[][] }) {
  return deps.records.createMessage({ conversationId, author: { kind: 'plugin', plugin: CHAT_PLUGIN }, blocks, ...extra })
}

export class AnswerMessage {
  text = ''
  private id: Ulid | undefined
  private timer: unknown
  private last: number | undefined
  private writes: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly deps: ChatDeps,
    private readonly conversationId: Ulid,
  ) {}

  add(delta: string): void {
    this.text += delta
    if (this.timer !== undefined) return
    const wait = this.last === undefined ? 0 : this.last + EDIT_EVERY_MS - this.deps.clock.now()
    if (wait <= 0) this.flush()
    else
      this.timer = this.deps.clock.setTimeout(() => {
        this.flush()
      }, wait)
  }

  async finish(notes: string[], actions: ActionButton[][]): Promise<Message | undefined> {
    await this.settle()
    const blocks = [...(this.text === '' ? [] : [this.text]), ...notes].map(markdown)
    if (this.id === undefined) return createAnswer(this.deps, this.conversationId, blocks, { notify: true, actions })
    return this.deps.records.updateMessage(this.id, { blocks, actions, notify: true })
  }

  async pause(): Promise<void> {
    await this.settle()
    if (this.id !== undefined) await this.deps.records.updateMessage(this.id, { blocks: [markdown(this.text)] })
  }

  private async settle(): Promise<void> {
    this.deps.clock.clearTimeout(this.timer)
    this.timer = undefined
    await this.writes
  }

  private flush(): void {
    this.timer = undefined
    this.last = this.deps.clock.now()
    const blocks = [markdown(this.text)]
    this.writes = this.writes
      .then(async () => {
        if (this.id === undefined) this.id = (await createAnswer(this.deps, this.conversationId, blocks, { notify: false })).id
        else await this.deps.records.updateMessage(this.id, { blocks })
      })
      .catch(chatFailure(this.deps))
  }
}
