import { ALARM_RUNS_FOREVER } from '@scherff/sdk'
import type { RetentionConfig } from '../config/hub-config'
import { num } from './db'
import type { Db } from './db'
import { FLOOR_KEY } from './events'
import { removeBlob } from './files'
import { readLimitOverrides } from './alarms'

const DAY_MS = 24 * 60 * 60 * 1000

function cutoff(now: number, days: number | null): number | undefined {
  return days === null ? undefined : now - days * DAY_MS
}

async function sweepMessages(db: Db, before: number): Promise<void> {
  await db.sql.begin(async (tx) => {
    await tx`delete from refs where kind = 'action' and core_id in
      (select id from actions where message_id in (select id from messages where created_at < ${before}))`
    await tx`delete from refs where kind = 'message' and core_id in (select id from messages where created_at < ${before})`
    await tx`delete from actions where message_id in (select id from messages where created_at < ${before})`
    await tx`delete from messages where created_at < ${before}`
  })
}

async function sweepFiles(db: Db, filesDir: string, before: number): Promise<void> {
  const rows = await db.sql<{ id: string }[]>`select id from files where created_at < ${before}`
  for (const { id } of rows) {
    await db.sql.begin(async (tx) => {
      await tx`delete from refs where kind = 'file' and core_id = ${id}`
      await tx`delete from files where id = ${id}`
    })
    removeBlob(filesDir, id)
  }
}

async function sweepEvents(db: Db, before: number): Promise<void> {
  await db.sql.begin(async (tx) => {
    const rows = await tx<{ seq: unknown }[]>`select max(seq) as seq from events where at < ${before}`
    const seq = rows[0]?.seq
    if (seq === null || seq === undefined) return
    await tx`delete from events where seq <= ${num(seq)}`
    await tx`insert into settings (key, value) values (${FLOOR_KEY}, ${String(num(seq))})
      on conflict (key) do update set value = excluded.value`
  })
}

async function sweepAlarmRuns(db: Db, before: number): Promise<void> {
  await db.sql.begin(async (tx) => {
    await tx`delete from alarm_runs where fired_at < ${before}
      and state in ('delivered', 'failed', 'interrupted', 'superseded', 'missed')`
    await tx`delete from alarms where status in ('done', 'cancelled') and updated_at < ${before}
      and not exists (select 1 from alarm_runs where alarm_runs.alarm_id = alarms.id)`
  })
}

export async function sweepAll(db: Db, filesDir: string, retention: RetentionConfig, alarmRunsDays: number | null, now: number): Promise<void> {
  const messages = cutoff(now, retention.messagesDays)
  if (messages !== undefined) await sweepMessages(db, messages)
  const files = cutoff(now, retention.filesDays)
  if (files !== undefined) await sweepFiles(db, filesDir, files)
  const events = cutoff(now, retention.eventsDays)
  if (events !== undefined) await sweepEvents(db, events)
  const overrides = await readLimitOverrides(db)
  const runs = cutoff(now, overrides.runsDays === ALARM_RUNS_FOREVER ? null : (overrides.runsDays ?? alarmRunsDays))
  if (runs !== undefined) await sweepAlarmRuns(db, runs)
}
