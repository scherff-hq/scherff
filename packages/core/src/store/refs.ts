import type { AdapterRefs, RefKind, Ulid } from '@scherff/sdk'
import type { Db } from './db'

export function refsFor(db: Db, adapter: string): AdapterRefs {
  const { sql } = db
  return {
    async put(kind: RefKind, coreId: Ulid, externalId: string) {
      await sql.begin(async (tx) => {
        await tx`delete from refs where adapter = ${adapter} and kind = ${kind} and external_id = ${externalId} and core_id <> ${coreId}`
        await tx`insert into refs (adapter, kind, core_id, external_id) values (${adapter}, ${kind}, ${coreId}, ${externalId})
          on conflict (adapter, kind, core_id) do update set external_id = excluded.external_id`
      })
    },
    async external(kind, coreId) {
      const rows = await sql<{ external_id: string }[]>`select external_id from refs where adapter = ${adapter} and kind = ${kind} and core_id = ${coreId}`
      return rows[0]?.external_id
    },
    async core(kind, externalId) {
      const rows = await sql<{ core_id: string }[]>`select core_id from refs where adapter = ${adapter} and kind = ${kind} and external_id = ${externalId}`
      return rows[0]?.core_id
    },
    async drop(kind, coreId) {
      await sql`delete from refs where adapter = ${adapter} and kind = ${kind} and core_id = ${coreId}`
    },
  }
}
