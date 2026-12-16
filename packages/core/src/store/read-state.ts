import type { ReadStateEntry } from '@scherff/sdk'
import { num } from './db'
import type { Db } from './db'

interface Row {
  id: string
  read_up_to: string | null
  unread: unknown
}

const USER_AUTHOR = JSON.stringify({ kind: 'user' })

export function readState(db: Db): () => Promise<ReadStateEntry[]> {
  const { sql } = db
  return async () => {
    const rows = await sql<Row[]>`
      select c.id as id, s.value as read_up_to,
        (select count(*) from messages m
          where m.conversation_id = c.id and m.deleted_at is null and m.author <> ${USER_AUTHOR}
            and (s.value is null or m.id > s.value)) as unread
      from conversations c left join settings s on s.key = 'read.' || c.id
      order by c.id`
    return rows.map((r) => ({ conversationId: r.id, ...(r.read_up_to === null ? {} : { readUpTo: r.read_up_to }), unread: num(r.unread) }))
  }
}
