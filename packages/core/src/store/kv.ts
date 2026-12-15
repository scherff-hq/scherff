import type { AdapterKv } from '@scherff/sdk'
import type { Clock } from '../util/clock'
import type { Db } from './db'

export const KV_MAX_KEY = 200
export const KV_MAX_VALUE_BYTES = 256 * 1024

const encoder = new TextEncoder()

function serialize(value: unknown): string {
  const text = JSON.stringify(value)
  if (typeof text !== 'string') throw new Error('kv value must be JSON serializable')
  if (encoder.encode(text).length > KV_MAX_VALUE_BYTES) throw new Error(`kv value exceeds ${String(KV_MAX_VALUE_BYTES)} bytes`)
  return text
}

function checkKey(key: string): void {
  if (key.length === 0 || key.length > KV_MAX_KEY) throw new Error(`kv key must be 1 to ${String(KV_MAX_KEY)} characters`)
}

function byKey(a: { key: string }, b: { key: string }): number {
  if (a.key === b.key) return 0
  return a.key < b.key ? -1 : 1
}

export function kvFor(db: Db, adapter: string, clock: Clock): AdapterKv {
  const { sql } = db
  return {
    async get(key) {
      const rows = await sql<{ value: string }[]>`select value from adapter_kv where adapter = ${adapter} and key = ${key}`
      const row = rows[0]
      return row === undefined ? undefined : (JSON.parse(row.value) as unknown)
    },
    async put(key, value) {
      checkKey(key)
      const text = serialize(value)
      await sql`insert into adapter_kv (adapter, key, value, updated_at) values (${adapter}, ${key}, ${text}, ${clock.now()})
        on conflict (adapter, key) do update set value = excluded.value, updated_at = excluded.updated_at`
    },
    async delete(key) {
      await sql`delete from adapter_kv where adapter = ${adapter} and key = ${key}`
    },
    async list(prefix) {
      const length = Array.from(prefix).length
      const rows = await sql<
        { key: string; value: string }[]
      >`select key, value from adapter_kv where adapter = ${adapter} and substr(key, 1, ${length}) = ${prefix}`
      return rows.map((r) => ({ key: r.key, value: JSON.parse(r.value) as unknown })).sort(byKey)
    },
  }
}
