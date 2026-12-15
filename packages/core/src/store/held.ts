import type { Ulid } from '@scherff/sdk'
import { flag, num, optStr } from './db'
import type { Db } from './db'

export interface HeldEntry {
  id: Ulid
  conversationId: Ulid
  messageId?: Ulid
  text: string
}

export interface HeldState {
  conversationId: Ulid
  messageId?: Ulid
  stalled: boolean
}

export interface HeldRepo {
  entries(conversationId: Ulid): Promise<HeldEntry[]>
  add(entry: HeldEntry): Promise<void>
  setText(id: Ulid, text: string): Promise<void>
  remove(id: Ulid): Promise<void>
  state(conversationId: Ulid): Promise<HeldState | undefined>
  setState(state: HeldState): Promise<void>
  clear(conversationId: Ulid): Promise<void>
  conversations(): Promise<Ulid[]>
}

interface EntryRow {
  id: string
  conversation_id: string
  message_id: string | null
  text: string
}

interface StateRow {
  conversation_id: string
  message_id: string | null
  stalled: unknown
}

export function heldRepo(db: Db): HeldRepo {
  const { sql } = db
  return {
    async entries(conversationId) {
      const rows = await sql<EntryRow[]>`select id, conversation_id, message_id, text from held_entries where conversation_id = ${conversationId} order by id`
      return rows.map((r) => {
        const messageId = optStr(r.message_id)
        return { id: r.id, conversationId: r.conversation_id, text: r.text, ...(messageId === undefined ? {} : { messageId }) }
      })
    },
    async add(entry) {
      await sql`insert into held_entries (id, conversation_id, message_id, text) values (${entry.id}, ${entry.conversationId}, ${entry.messageId ?? null}, ${entry.text})`
    },
    async setText(id, text) {
      await sql`update held_entries set text = ${text} where id = ${id}`
    },
    async remove(id) {
      await sql`delete from held_entries where id = ${id}`
    },
    async state(conversationId) {
      const rows = await sql<StateRow[]>`select conversation_id, message_id, stalled from held_state where conversation_id = ${conversationId}`
      const row = rows[0]
      if (row === undefined) return undefined
      const messageId = optStr(row.message_id)
      return { conversationId: row.conversation_id, stalled: flag(row.stalled), ...(messageId === undefined ? {} : { messageId }) }
    },
    async setState(state) {
      await sql`insert into held_state (conversation_id, message_id, stalled) values (${state.conversationId}, ${state.messageId ?? null}, ${state.stalled ? 1 : 0})
        on conflict (conversation_id) do update set message_id = excluded.message_id, stalled = excluded.stalled`
    },
    async clear(conversationId) {
      await sql.begin(async (tx) => {
        await tx`delete from held_entries where conversation_id = ${conversationId}`
        await tx`delete from held_state where conversation_id = ${conversationId}`
      })
    },
    async conversations() {
      const rows = await sql<{ conversation_id: string; n: unknown }[]>`select conversation_id, count(*) as n from held_entries group by conversation_id`
      return rows.filter((r) => num(r.n) > 0).map((r) => r.conversation_id)
    },
  }
}
