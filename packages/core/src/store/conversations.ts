import { conversationSchema } from '@scherff/sdk'
import type { Conversation, Ulid } from '@scherff/sdk'
import { num, omitUndefined, optStr } from './db'
import type { Db } from './db'

interface Row {
  id: string
  kind: string
  title: string
  title_source: string | null
  rolled_from: string | null
  status: string
  machine_id: string | null
  cwd: string | null
  session_id: string | null
  provider: string | null
  plugin: string | null
  created_at: unknown
  updated_at: unknown
}

export type ConversationPatch = Partial<Omit<Conversation, 'id' | 'createdAt'>>

export interface ConversationRepo {
  create(conversation: Conversation): Promise<void>
  get(id: Ulid): Promise<Conversation | undefined>
  update(id: Ulid, patch: ConversationPatch): Promise<Conversation | undefined>
  list(): Promise<Conversation[]>
  findBySession(machineId: string, sessionId: string): Promise<Conversation | undefined>
  findByTag(machineId: string, tag: string): Promise<Conversation | undefined>
  bindTag(machineId: string, tag: string, conversationId: Ulid): Promise<void>
}

function toConversation(r: Row): Conversation {
  return conversationSchema.parse(
    omitUndefined({
      id: r.id,
      kind: r.kind,
      title: r.title,
      titleSource: optStr(r.title_source),
      rolledFrom: optStr(r.rolled_from),
      status: r.status,
      machineId: optStr(r.machine_id),
      cwd: optStr(r.cwd),
      sessionId: optStr(r.session_id),
      provider: optStr(r.provider),
      plugin: optStr(r.plugin),
      createdAt: num(r.created_at),
      updatedAt: num(r.updated_at),
    }),
  )
}

export function conversationRepo(db: Db): ConversationRepo {
  const { sql } = db
  const get = async (id: Ulid) => {
    const rows = await sql<Row[]>`select * from conversations where id = ${id}`
    const row = rows[0]
    return row === undefined ? undefined : toConversation(row)
  }
  const one = (rows: Row[]) => {
    const row = rows[0]
    return row === undefined ? undefined : toConversation(row)
  }
  return {
    get,
    async create(c) {
      await sql`insert into conversations (id, kind, title, title_source, rolled_from, status, machine_id, cwd, session_id, provider, plugin, created_at, updated_at)
        values (${c.id}, ${c.kind}, ${c.title}, ${c.titleSource ?? null}, ${c.rolledFrom ?? null}, ${c.status}, ${c.machineId ?? null}, ${c.cwd ?? null}, ${c.sessionId ?? null},
          ${c.provider ?? null}, ${c.plugin ?? null}, ${c.createdAt}, ${c.updatedAt})`
    },
    async update(id, patch) {
      return sql.begin(async (tx) => {
        const rows =
          db.dialect.kind === 'postgres'
            ? await tx<Row[]>`select * from conversations where id = ${id} for update`
            : await tx<Row[]>`select * from conversations where id = ${id}`
        const row = rows[0]
        if (row === undefined) return undefined
        const current = toConversation(row)
        const next = conversationSchema.parse({ ...current, ...omitUndefined(patch), id, createdAt: current.createdAt })
        await tx`update conversations set kind = ${next.kind}, title = ${next.title}, title_source = ${next.titleSource ?? null},
          rolled_from = ${next.rolledFrom ?? null}, status = ${next.status},
          machine_id = ${next.machineId ?? null}, cwd = ${next.cwd ?? null}, session_id = ${next.sessionId ?? null},
          provider = ${next.provider ?? null}, plugin = ${next.plugin ?? null}, updated_at = ${next.updatedAt} where id = ${id}`
        return next
      })
    },
    async list() {
      const rows = await sql<Row[]>`select * from conversations order by id`
      return rows.map(toConversation)
    },
    async findBySession(machineId, sessionId) {
      return one(await sql<Row[]>`select * from conversations where machine_id = ${machineId} and session_id = ${sessionId} order by id limit 1`)
    },
    async findByTag(machineId, tag) {
      return one(
        await sql<Row[]>`select c.* from conversations c join conversation_tags t on t.conversation_id = c.id
          where t.machine_id = ${machineId} and t.tag = ${tag} and c.machine_id = ${machineId}`,
      )
    },
    async bindTag(machineId, tag, conversationId) {
      await sql`insert into conversation_tags (machine_id, tag, conversation_id) values (${machineId}, ${tag}, ${conversationId})
        on conflict (machine_id, tag) do update set conversation_id = excluded.conversation_id`
    },
  }
}
