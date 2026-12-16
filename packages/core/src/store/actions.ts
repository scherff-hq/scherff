import { actionSchema, labelRefSchema } from '@scherff/sdk'
import type { ActionButton, Ulid } from '@scherff/sdk'
import type { SQL } from 'bun'
import type { Db } from './db'

interface Row {
  id: string
  conversation_id: string
  message_id: string
  action: string
  label: string
}

export interface StoredAction extends ActionButton {
  conversationId: Ulid
  messageId: Ulid
}

export interface ActionRepo {
  get(id: Ulid): Promise<StoredAction | undefined>
}

export async function replaceActions(q: SQL, conversationId: Ulid, messageId: Ulid, rows: ActionButton[][]): Promise<void> {
  await q`delete from actions where message_id = ${messageId}`
  for (const button of rows.flat()) {
    await q`insert into actions (id, conversation_id, message_id, action, label)
      values (${button.id}, ${conversationId}, ${messageId}, ${JSON.stringify(button.action)}, ${JSON.stringify(button.label)})`
  }
}

export function actionRepo(db: Db): ActionRepo {
  return {
    async get(id) {
      const rows = await db.sql<Row[]>`select * from actions where id = ${id}`
      const row = rows[0]
      if (row === undefined) return undefined
      return {
        id: row.id,
        conversationId: row.conversation_id,
        messageId: row.message_id,
        action: actionSchema.parse(JSON.parse(row.action)),
        label: labelRefSchema.parse(JSON.parse(row.label)),
      }
    },
  }
}
