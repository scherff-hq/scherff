import { coreEventSchema } from '@scherff/sdk'
import type { CoreEvent } from '@scherff/sdk'
import { num } from './db'
import type { Db } from './db'

interface Row {
  seq: unknown
  at: unknown
  type: string
  data: string
}

export interface EventRepo {
  append(type: string, data: object, at: number): Promise<number>
  after(seq: number, limit: number): Promise<CoreEvent[]>
  floor(): Promise<number>
  last(): Promise<number>
}

const LATEST_ONLY = 'dashboard.updated'

export const FLOOR_KEY = 'events.floor'

function toEvent(r: Row): CoreEvent {
  return coreEventSchema.parse({ ...(JSON.parse(r.data) as object), type: r.type, seq: num(r.seq), at: num(r.at) })
}

export function eventRepo(db: Db): EventRepo {
  const { sql } = db
  const floor = async () => {
    const rows = await sql<{ value: string }[]>`select value from settings where key = ${FLOOR_KEY}`
    return rows[0] === undefined ? 0 : Number(rows[0].value)
  }
  let latest = 0
  const insert = async (on: Db['sql'], type: string, data: object, at: number): Promise<number> => {
    const rows = await on<{ seq: unknown }[]>`insert into events (at, type, data) values (${at}, ${type}, ${JSON.stringify(data)}) returning seq`
    return num(rows[0]?.seq)
  }
  return {
    floor,
    async append(type, data, at) {
      if (type !== LATEST_ONLY) return insert(sql, type, data, at)
      latest = await sql.begin(async (tx) => {
        const seq = await insert(tx, type, data, at)
        await tx`delete from events where seq >= ${latest} and seq < ${seq} and type = ${LATEST_ONLY}`
        return seq
      })
      return latest
    },
    async after(seq, limit) {
      const rows = await sql<Row[]>`select seq, at, type, data from events where seq > ${seq} order by seq limit ${limit}`
      return rows.map(toEvent)
    },
    async last() {
      const rows = await sql<{ seq: unknown }[]>`select max(seq) as seq from events`
      const seq = rows[0]?.seq
      return seq === null || seq === undefined ? floor() : num(seq)
    },
  }
}
