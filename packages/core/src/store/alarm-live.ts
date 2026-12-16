import type { AlarmRepo } from './alarms'
import { num } from './db'
import type { Db } from './db'

const LIVE = ['active', 'paused']

export function liveRows(db: Db): Pick<AlarmRepo, 'countLive' | 'countLiveBy' | 'keepsOpen'> {
  const { sql } = db
  return {
    async countLive() {
      const rows = await sql<{ n: unknown }[]>`select count(*) as n from alarms where status in ('active', 'paused')`
      return num(rows[0]?.n)
    },
    async countLiveBy(conversationIds) {
      if (conversationIds.length === 0) return 0
      const rows = await sql<{ n: unknown }[]>`select count(*) as n from alarms
        where status in ${sql(LIVE)} and created_by_conversation_id in ${sql(conversationIds)}`
      return num(rows[0]?.n)
    },
    async keepsOpen(conversationIds) {
      if (conversationIds.length === 0) return false
      const rows = await sql<{ present: unknown }[]>`select 1 as present from alarms
        where status = 'active' and conversation_id in ${sql(conversationIds)} limit 1`
      return rows.length > 0
    },
  }
}
