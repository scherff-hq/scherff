import type { AlarmRepo } from './alarms'
import type { Db } from './db'

export function archiveRows(db: Db): Pick<AlarmRepo, 'setArchived' | 'archiveFinished' | 'softDelete'> {
  const { sql } = db
  return {
    async setArchived(id, at, now) {
      const rows = await sql<{ id: string }[]>`update alarms set archived_at = ${at ?? null}, updated_at = ${now}
        where id = ${id} and deleted_at is null returning id`
      return rows.length > 0
    },
    async archiveFinished(now) {
      const rows = await sql<{ id: string }[]>`update alarms set archived_at = ${now}, updated_at = ${now}
        where status = 'done' and schedule_kind = 'once' and archived_at is null and deleted_at is null returning id`
      return rows.length
    },
    async softDelete(id, now) {
      return sql.begin(async (tx) => {
        await tx`update alarms set status = 'cancelled', next_run_at = null where id = ${id} and status in ('active', 'paused')`
        const rows = await tx<{ id: string }[]>`update alarms set deleted_at = ${now}, updated_at = ${now}
          where id = ${id} and deleted_at is null returning id`
        if (rows.length > 0) await tx`update alarm_runs set state = 'superseded' where alarm_id = ${id} and state in ('pending', 'waiting')`
        return rows.length > 0
      })
    },
  }
}
