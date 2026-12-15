import type { Ulid } from '@scherff/sdk'
import { num } from './db'
import type { Db } from './db'

export type InteractionKind = 'permission' | 'ask'

export interface InteractionRow {
  id: Ulid
  kind: InteractionKind
  machineId: string
  tag: string
  conversationId: Ulid
  state: string
  data: string
  createdAt: number
}

export interface InteractionRepo {
  add(row: InteractionRow): Promise<void>
  get(id: Ulid): Promise<InteractionRow | undefined>
  save(id: Ulid, patch: { state?: string; data?: string }): Promise<void>
  remove(id: Ulid): Promise<void>
  forSession(machineId: string, tag: string, kind?: InteractionKind): Promise<InteractionRow[]>
  all(): Promise<InteractionRow[]>
}

interface Row {
  id: string
  kind: string
  machine_id: string
  tag: string
  conversation_id: string
  state: string
  data: string
  created_at: unknown
}

function toRow(r: Row): InteractionRow {
  return {
    id: r.id,
    kind: r.kind === 'permission' ? 'permission' : 'ask',
    machineId: r.machine_id,
    tag: r.tag,
    conversationId: r.conversation_id,
    state: r.state,
    data: r.data,
    createdAt: num(r.created_at),
  }
}

export function interactionRepo(db: Db): InteractionRepo {
  const { sql } = db
  return {
    async add(row) {
      await sql`insert into interactions (id, kind, machine_id, tag, conversation_id, state, data, created_at)
        values (${row.id}, ${row.kind}, ${row.machineId}, ${row.tag}, ${row.conversationId}, ${row.state}, ${row.data}, ${row.createdAt})`
    },
    async get(id) {
      const rows = await sql<Row[]>`select * from interactions where id = ${id}`
      const row = rows[0]
      return row === undefined ? undefined : toRow(row)
    },
    async save(id, patch) {
      if (patch.state !== undefined) await sql`update interactions set state = ${patch.state} where id = ${id}`
      if (patch.data !== undefined) await sql`update interactions set data = ${patch.data} where id = ${id}`
    },
    async remove(id) {
      await sql`delete from interactions where id = ${id}`
    },
    async forSession(machineId, tag, kind) {
      const rows =
        kind === undefined
          ? await sql<Row[]>`select * from interactions where machine_id = ${machineId} and tag = ${tag} order by id`
          : await sql<Row[]>`select * from interactions where machine_id = ${machineId} and tag = ${tag} and kind = ${kind} order by id`
      return rows.map(toRow)
    },
    async all() {
      const rows = await sql<Row[]>`select * from interactions order by id`
      return rows.map(toRow)
    },
  }
}
