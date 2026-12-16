import { num } from './db'
import type { Db } from './db'

export interface MachineRow {
  id: string
  name: string
  tokenHash: string
  createdAt: number
}

export interface MachineRepo {
  list(): Promise<MachineRow[]>
  insert(row: MachineRow): Promise<void>
  rotate(id: string, tokenHash: string): Promise<void>
  remove(id: string): Promise<boolean>
}

interface Raw {
  id: string
  name: string
  token_hash: string
  created_at: unknown
}

export function machineRepo(db: Db): MachineRepo {
  const { sql } = db
  return {
    async list() {
      const rows = await sql<Raw[]>`select id, name, token_hash, created_at from machines order by created_at, id`
      return rows.map((r) => ({ id: r.id, name: r.name, tokenHash: r.token_hash, createdAt: num(r.created_at) }))
    },
    async insert(row) {
      await sql`insert into machines (id, name, token_hash, created_at) values (${row.id}, ${row.name}, ${row.tokenHash}, ${row.createdAt})`
    },
    async rotate(id, tokenHash) {
      await sql`update machines set token_hash = ${tokenHash} where id = ${id}`
    },
    async remove(id) {
      const rows = await sql<{ id: string }[]>`delete from machines where id = ${id} returning id`
      return rows.length > 0
    },
  }
}
