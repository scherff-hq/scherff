import type { AlarmRunState } from '@scherff/protocol'
import type { Ulid } from '@scherff/sdk'
import type { RunPatch } from './alarms'
import type { Db } from './db'

const ALARM_REVOKED_PREFIX = 'alarms.revoked.'

export async function moveRun(db: Db, id: Ulid, from: AlarmRunState[], patch: RunPatch): Promise<boolean> {
  const { sql } = db
  if (from.length === 0) return false
  const rows = await sql<{ id: string }[]>`update alarm_runs set
        state = coalesce(cast(${patch.state ?? null} as text), state),
        conversation_id = coalesce(cast(${patch.conversationId ?? null} as text), conversation_id),
        machine_id = coalesce(cast(${patch.machineId ?? null} as text), machine_id),
        delivered_at = coalesce(cast(${patch.deliveredAt ?? null} as bigint), delivered_at),
        error_code = coalesce(cast(${patch.errorCode ?? null} as text), error_code),
        error_params = coalesce(cast(${patch.errorParams === undefined ? null : JSON.stringify(patch.errorParams)} as text), error_params)
      where id = ${id} and state in ${sql(from)} returning id`
  return rows.length > 0
}

export async function cancelForMachine(db: Db, machineId: string, now: number): Promise<number> {
  const { sql } = db
  return sql.begin(async (tx) => {
    await tx`update alarm_runs set state = 'failed', error_code = 'alarm_target_gone', error_params = null
        where state in ('pending', 'waiting') and alarm_id in (select id from alarms where status in ('active', 'paused')
          and ((target_kind = 'session' and machine_id = ${machineId})
            or (target_kind = 'conversation' and conversation_id in (select id from conversations where machine_id = ${machineId}))))`
    const rows = await tx<{ id: string }[]>`update alarms set status = 'cancelled', next_run_at = null, updated_at = ${now}
        where status in ('active', 'paused')
          and ((target_kind = 'session' and machine_id = ${machineId})
            or (target_kind = 'conversation' and conversation_id in (select id from conversations where machine_id = ${machineId})))
        returning id`
    if (rows.length > 0) {
      await tx`insert into settings (key, value) values (${ALARM_REVOKED_PREFIX + machineId}, ${String(rows.length)})
        on conflict (key) do update set value = excluded.value`
    }
    return rows.length
  })
}

export async function takeRevoked(db: Db): Promise<{ machineId: string; count: number }[]> {
  const rows = await db.sql<{ key: string; value: string }[]>`delete from settings where key like ${`${ALARM_REVOKED_PREFIX}%`} returning key, value`
  return rows.map((row) => ({ machineId: row.key.slice(ALARM_REVOKED_PREFIX.length), count: Number(row.value) }))
}
