import { messageSchema } from '@scherff/sdk'
import type { Message, Ulid } from '@scherff/sdk'
import { replaceActions } from './actions'
import { flag, num, omitUndefined, optNum, optStr } from './db'
import type { Db } from './db'

interface Row {
  id: string
  conversation_id: string
  author: string
  blocks: string
  actions: string
  notify: unknown
  reply_to: string | null
  origin: string | null
  delivery: string | null
  edited_at: unknown
  deleted_at: unknown
  created_at: unknown
}

export const DEFAULT_PAGE_SIZE = 50

const OWNER_AUTHOR = JSON.stringify({ kind: 'user' })

export type MessagePatch = Partial<Pick<Message, 'blocks' | 'actions' | 'notify' | 'editedAt' | 'deletedAt' | 'delivery'>>

export interface MessageRepo {
  create(message: Message): Promise<void>
  get(id: Ulid): Promise<Message | undefined>
  update(id: Ulid, patch: MessagePatch): Promise<Message | undefined>
  markAnswered(conversationId: Ulid): Promise<Message[]>
  page(conversationId: Ulid, page?: { beforeId?: Ulid; limit?: number }): Promise<Message[]>
}

function parseJson(text: string): unknown {
  return JSON.parse(text)
}

function toMessage(r: Row): Message {
  return messageSchema.parse(
    omitUndefined({
      id: r.id,
      conversationId: r.conversation_id,
      author: parseJson(r.author),
      blocks: parseJson(r.blocks),
      actions: parseJson(r.actions),
      notify: flag(r.notify),
      replyTo: optStr(r.reply_to),
      origin: optStr(r.origin),
      delivery: optStr(r.delivery),
      editedAt: optNum(r.edited_at),
      deletedAt: optNum(r.deleted_at),
      createdAt: num(r.created_at),
    }),
  )
}

export function messageRepo(db: Db): MessageRepo {
  const { sql } = db
  const get = async (id: Ulid) => {
    const rows = await sql<Row[]>`select * from messages where id = ${id}`
    const row = rows[0]
    return row === undefined ? undefined : toMessage(row)
  }
  return {
    get,
    async create(m) {
      await sql.begin(async (tx) => {
        await tx`insert into messages (id, conversation_id, author, blocks, actions, notify, reply_to, origin, delivery, edited_at, deleted_at, created_at)
          values (${m.id}, ${m.conversationId}, ${JSON.stringify(m.author)}, ${JSON.stringify(m.blocks)}, ${JSON.stringify(m.actions)},
            ${m.notify ? 1 : 0}, ${m.replyTo ?? null}, ${m.origin ?? null}, ${m.delivery ?? null}, ${m.editedAt ?? null}, ${m.deletedAt ?? null}, ${m.createdAt})`
        await replaceActions(tx, m.conversationId, m.id, m.actions)
      })
    },
    async update(id, patch) {
      return sql.begin(async (tx) => {
        const rows =
          db.dialect.kind === 'postgres'
            ? await tx<Row[]>`select * from messages where id = ${id} for update`
            : await tx<Row[]>`select * from messages where id = ${id}`
        const row = rows[0]
        if (row === undefined) return undefined
        const next = messageSchema.parse({ ...toMessage(row), ...omitUndefined(patch), ...(row.delivery === 'read' ? { delivery: 'read' } : {}) })
        await tx`update messages set blocks = ${JSON.stringify(next.blocks)}, actions = ${JSON.stringify(next.actions)},
          notify = ${next.notify ? 1 : 0}, delivery = ${next.delivery ?? null}, edited_at = ${next.editedAt ?? null}, deleted_at = ${next.deletedAt ?? null} where id = ${id}`
        await replaceActions(tx, next.conversationId, id, next.actions)
        return next
      })
    },
    async markAnswered(conversationId) {
      return sql.begin(async (tx) => {
        const rows =
          db.dialect.kind === 'postgres'
            ? await tx<Row[]>`select * from messages where conversation_id = ${conversationId} and author = ${OWNER_AUTHOR}
                and delivery = 'delivered' and deleted_at is null order by id for update`
            : await tx<Row[]>`select * from messages where conversation_id = ${conversationId} and author = ${OWNER_AUTHOR}
                and delivery = 'delivered' and deleted_at is null order by id`
        for (const row of rows) await tx`update messages set delivery = 'read' where id = ${row.id}`
        return rows.map((row) => ({ ...toMessage(row), delivery: 'read' as const }))
      })
    },
    async page(conversationId, { beforeId, limit = DEFAULT_PAGE_SIZE } = {}) {
      const rows =
        beforeId === undefined
          ? await sql<Row[]>`select * from messages where conversation_id = ${conversationId} order by id desc limit ${limit}`
          : await sql<Row[]>`select * from messages where conversation_id = ${conversationId} and id < ${beforeId} order by id desc limit ${limit}`
      return rows.reverse().map(toMessage)
    },
  }
}
