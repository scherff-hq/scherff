import type { Records } from '../bus/records'
import type { ActionHandler } from '../input/common'
import { OK, refuse } from '../input/common'
import type { Store } from '../store/store'
import type { ActionButton, Block, Message } from '@scherff/sdk'

export async function createDismissable(records: Records, conversationId: string, blocks: Block[], rows: ActionButton[][]): Promise<Message> {
  const created = await records.createMessage({ conversationId, author: { kind: 'system' }, blocks, actions: rows, notify: false })
  const cancel = records.button({ type: 'message.dismiss', messageId: created.id }, { code: 'button_cancel' })
  return (await records.updateMessage(created.id, { actions: [...rows, [cancel]] })) ?? created
}

export function dismissAction(store: Store, records: Records): ActionHandler<'message.dismiss'> {
  return async (action) => {
    const message = await store.messages.get(action.messageId)
    const own = message?.actions.some((row) => row.some((b) => b.action.type === 'message.dismiss' && b.action.messageId === action.messageId))
    if (message === undefined || message.deletedAt !== undefined || message.author.kind !== 'system' || own !== true) return refuse('action_stale')
    await records.deleteMessage(action.messageId)
    return OK
  }
}
