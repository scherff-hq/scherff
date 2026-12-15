import type { ActionButton, NoticeCode, Ulid } from '@scherff/sdk'
import { OK, refuse } from '../input/common'
import type { ActionHandler } from '../input/common'
import { newUlid } from '../util/ulid'
import { noticeBlock } from './chat'
import type { ControlDeps } from './common'

interface Pending {
  machineId: string
  requestId: string
  cwd: string
  messageId?: Ulid
  closed?: NoticeCode
}

export class Trust {
  private readonly pending = new Map<Ulid, Pending>()

  constructor(private readonly deps: ControlDeps) {}

  async onRequest(machineId: string, requestId: string, cwd: string): Promise<void> {
    const { records, chat, clock } = this.deps
    const id = newUlid(clock.now())
    const entry: Pending = { machineId, requestId, cwd }
    this.pending.set(id, entry)
    const machine = (await this.deps.machines()).find((m) => m.id === machineId)
    const buttons: ActionButton[] = [
      records.button({ type: 'trust.answer', requestId: id, trust: true }, { code: 'button_trust_yes' }),
      records.button({ type: 'trust.answer', requestId: id, trust: false }, { code: 'button_trust_no' }),
    ]
    const message = await chat.say([noticeBlock('trust_ask', { cwd, machine: machine?.name ?? machineId })], { actions: [buttons], notify: true })
    entry.messageId = message.id
    if (entry.closed !== undefined) await this.show(entry, entry.closed)
  }

  async onCancel(machineId: string, requestId: string): Promise<void> {
    for (const [id, entry] of [...this.pending]) {
      if (entry.machineId === machineId && entry.requestId === requestId) await this.close(id, 'trust_elsewhere')
    }
  }

  async onGone(machineId: string): Promise<void> {
    for (const [id, entry] of [...this.pending]) if (entry.machineId === machineId) await this.close(id, 'trust_elsewhere')
  }

  answer(): ActionHandler<'trust.answer'> {
    return async (action) => {
      const entry = this.pending.get(action.requestId)
      if (entry === undefined) return refuse('action_stale')
      if (!this.deps.links.trustReply(entry.machineId, entry.requestId, action.trust)) return refuse('offline')
      this.pending.delete(action.requestId)
      const code = action.trust ? 'trusted' : 'refused'
      entry.closed = code
      await this.show(entry, code)
      return OK
    }
  }

  private async close(id: Ulid, code: NoticeCode): Promise<void> {
    const entry = this.pending.get(id)
    if (entry === undefined) return
    this.pending.delete(id)
    entry.closed = code
    await this.show(entry, code)
  }

  private async show(entry: Pending, code: NoticeCode): Promise<void> {
    if (entry.messageId === undefined) return
    await this.deps.records.updateMessage(entry.messageId, { blocks: [noticeBlock(code, { cwd: entry.cwd })], actions: [] })
  }
}
