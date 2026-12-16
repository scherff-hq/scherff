import type { Db } from './db'

export interface ToolkitTokenRepo {
  has(machineId: string): Promise<boolean>
  set(machineId: string, tokenHash: string, createdAt: number): Promise<void>
  machineOf(tokenHash: string): Promise<string | undefined>
  remove(machineId: string): Promise<boolean>
}

export function toolkitTokenRepo(db: Db): ToolkitTokenRepo {
  const { sql } = db
  return {
    async has(machineId) {
      const rows = await sql<{ present: number }[]>`select 1 as present from toolkit_tokens where machine_id = ${machineId}`
      return rows.length > 0
    },
    async set(machineId, tokenHash, createdAt) {
      await sql`insert into toolkit_tokens (machine_id, token_hash, created_at) values (${machineId}, ${tokenHash}, ${createdAt})
        on conflict (machine_id) do update set token_hash = excluded.token_hash, created_at = excluded.created_at`
    },
    async machineOf(tokenHash) {
      const rows = await sql<{ machine_id: string }[]>`select machine_id from toolkit_tokens where token_hash = ${tokenHash}`
      return rows[0]?.machine_id
    },
    async remove(machineId) {
      const rows = await sql<{ machine_id: string }[]>`delete from toolkit_tokens where machine_id = ${machineId} returning machine_id`
      return rows.length > 0
    },
  }
}
