import { describe, expect } from 'bun:test'
import { newUlid } from '../../src/index'
import type { Alarm } from '../../src/index'
import type { StoreEnv } from '../support/stores'
import { alarmRepo } from '../../src/store/alarms'
import { openDb } from '../../src/store/db'
import { migrate } from '../../src/store/migrate'
import { rejection, rig } from '../support/helpers'
import { eachStore } from '../support/stores'

const NOW = 1_700_000_000_000
const MINUTE = 60_000

function alarmAt(over: Partial<Alarm> = {}): Alarm {
  return {
    id: newUlid(NOW),
    title: 'nightly',
    status: 'active',
    target: { kind: 'session', machineId: 'laptop', cwd: '/work', provider: 'claude' },
    prompt: `run ${Math.random().toString(36)}`,
    schedule: { kind: 'cron', cron: '0 3 * * *', timezone: 'UTC' },
    nextRunAt: NOW + MINUTE,
    notifyOnFire: true,
    createdBy: { kind: 'user' },
    createdVia: 'web',
    consecutiveFailures: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  }
}

async function withRawDb(env: StoreEnv, fn: (db: Awaited<ReturnType<typeof openDb>>, repo: ReturnType<typeof alarmRepo>) => Promise<void>): Promise<void> {
  const db = await openDb(env.url, env.home)
  try {
    await migrate(db)
    await fn(db, alarmRepo(db))
  } finally {
    await db.sql.close()
  }
}

const once = { kind: 'once' as const, runAt: NOW }

describe('alarm archive and soft delete', () => {
  eachStore('the archive and deleted columns exist after migration and survive a reopen', async (env) => {
    const first = await env.open()
    const alarm = alarmAt()
    await first.alarms.insert(alarm)
    await first.alarms.setArchived(alarm.id, NOW + 5, NOW + 5)
    await first.alarms.softDelete(alarm.id, NOW + 9)
    await first.close()
    const second = await env.open()
    expect(await second.alarms.get(alarm.id)).toMatchObject({ archivedAt: NOW + 5, deletedAt: NOW + 9 })
  })

  eachStore('setArchived archives and restores without touching the schedule', async (env) => {
    const { store } = await rig(env)
    const alarm = alarmAt()
    await store.alarms.insert(alarm)
    expect(await store.alarms.setArchived(alarm.id, NOW + 1, NOW + 1)).toBe(true)
    expect(await store.alarms.get(alarm.id)).toMatchObject({ status: 'active', nextRunAt: NOW + MINUTE, archivedAt: NOW + 1 })
    expect(await store.alarms.setArchived(alarm.id, undefined, NOW + 2)).toBe(true)
    expect((await store.alarms.get(alarm.id))?.archivedAt).toBeUndefined()
  })

  eachStore('list excludes deleted alarms but the row stays in the database', async (env) => {
    const { store } = await rig(env)
    const keep = alarmAt()
    const gone = alarmAt()
    await store.alarms.insert(keep)
    await store.alarms.insert(gone)
    expect(await store.alarms.softDelete(gone.id, NOW + 1)).toBe(true)
    expect((await store.alarms.list()).map((a) => a.id)).toEqual([keep.id])
    expect(await store.alarms.get(gone.id)).toMatchObject({ deletedAt: NOW + 1 })
    expect(await store.alarms.softDelete(gone.id, NOW + 2)).toBe(false)
    expect(await store.alarms.setArchived(gone.id, NOW + 2, NOW + 2)).toBe(false)
  })

  eachStore('a soft-deleted live alarm is cancelled, leaves due and earliest, and cannot be claimed', async (env) => {
    const { store } = await rig(env)
    const alarm = alarmAt({ schedule: once, nextRunAt: NOW })
    await store.alarms.insert(alarm)
    expect(await store.alarms.due(NOW)).toHaveLength(1)
    await store.alarms.softDelete(alarm.id, NOW)
    expect(await store.alarms.get(alarm.id)).toMatchObject({ status: 'cancelled' })
    expect(await store.alarms.due(NOW + MINUTE)).toEqual([])
    expect(await store.alarms.earliest()).toBeUndefined()
    const claim = await store.alarms.claim({
      alarmId: alarm.id,
      due: NOW,
      next: undefined,
      status: 'done',
      now: NOW,
      run: { id: newUlid(NOW), scheduledFor: NOW, late: false, skipped: 0, state: 'pending' },
    })
    expect(claim).toBeUndefined()
  })

  eachStore('soft delete supersedes queued runs', async (env) => {
    const { store } = await rig(env)
    const alarm = alarmAt({ schedule: once, nextRunAt: NOW })
    await store.alarms.insert(alarm)
    const run = await store.alarms.claim({
      alarmId: alarm.id,
      due: NOW,
      next: NOW + MINUTE,
      status: 'active',
      now: NOW,
      run: { id: newUlid(NOW), scheduledFor: NOW, late: false, skipped: 0, state: 'waiting' },
    })
    await store.alarms.softDelete(alarm.id, NOW)
    expect((await store.alarms.runs(alarm.id)).find((r) => r.id === run?.id)?.state).toBe('superseded')
  })

  eachStore('an archived active alarm is still due', async (env) => {
    const { store } = await rig(env)
    const alarm = alarmAt({ schedule: once, nextRunAt: NOW })
    await store.alarms.insert(alarm)
    await store.alarms.setArchived(alarm.id, NOW, NOW)
    expect((await store.alarms.due(NOW)).map((a) => a.id)).toEqual([alarm.id])
    expect(await store.alarms.earliest()).toBe(NOW)
  })

  eachStore('archiveFinished takes only spent one-shot alarms in one statement', async (env) => {
    const { store } = await rig(env)
    const spent = alarmAt({ schedule: once, status: 'done' })
    const spentToo = alarmAt({ schedule: once, status: 'done' })
    const pending = alarmAt({ schedule: { kind: 'once', runAt: NOW + MINUTE } })
    const paused = alarmAt({ schedule: { kind: 'once', runAt: NOW + MINUTE }, status: 'paused' })
    const cancelled = alarmAt({ schedule: once, status: 'cancelled' })
    const recurring = alarmAt({ status: 'done' })
    const already = alarmAt({ schedule: once, status: 'done', archivedAt: NOW - 1 })
    const removed = alarmAt({ schedule: once, status: 'done' })
    for (const a of [spent, spentToo, pending, paused, cancelled, recurring, already, removed]) await store.alarms.insert(a)
    await store.alarms.setArchived(already.id, NOW - 1, NOW - 1)
    await store.alarms.softDelete(removed.id, NOW)
    expect(await store.alarms.archiveFinished(NOW + 1)).toBe(2)
    const archived = (await store.alarms.list()).filter((a) => a.archivedAt !== undefined).map((a) => a.id)
    expect(archived.sort()).toEqual([spent.id, spentToo.id, already.id].sort())
    expect(await store.alarms.archiveFinished(NOW + 2)).toBe(0)
    expect((await store.alarms.get(already.id))?.archivedAt).toBe(NOW - 1)
    expect((await store.alarms.get(removed.id))?.archivedAt).toBeUndefined()
  })

  eachStore('removing a live alarm frees its content key for a new alarm', async (env) => {
    const { store } = await rig(env)
    const alarm = alarmAt({ prompt: 'same' })
    await store.alarms.insert(alarm)
    await store.alarms.softDelete(alarm.id, NOW)
    await store.alarms.insert(alarmAt({ prompt: 'same' }))
    expect(await store.alarms.list()).toHaveLength(1)
  })

  eachStore('upgrading a database at the previous schema adds the columns, keeps its alarms and reruns cleanly', async (env) => {
    await withRawDb(env, async (db, repo) => {
      const { sql } = db
      await sql.unsafe('drop index alarms_visible')
      await sql.unsafe('alter table alarms drop column archived_at')
      await sql.unsafe('alter table alarms drop column deleted_at')
      await sql.unsafe('delete from schema_version where version = (select max(version) from schema_version)')
      await rejection(sql.unsafe('select archived_at from alarms'))
      const before = (await sql`select max(version) as version from schema_version`) as { version: unknown }[]
      const kept = alarmAt()
      const kept2 = alarmAt({ status: 'paused' })
      await repo.insert(kept)
      await repo.insert(kept2)
      await migrate(db)
      await migrate(db)
      const after = (await sql`select max(version) as version from schema_version`) as { version: unknown }[]
      expect(Number(after[0]?.version)).toBe(Number(before[0]?.version) + 1)
      const rows = (await sql`select id, archived_at, deleted_at from alarms order by id`) as { id: string; archived_at: unknown; deleted_at: unknown }[]
      expect(rows.map((r) => r.id).sort()).toEqual([kept.id, kept2.id].sort())
      expect(rows.every((r) => r.archived_at === null && r.deleted_at === null)).toBe(true)
      expect((await repo.list()).map((a) => a.id).sort()).toEqual([kept.id, kept2.id].sort())
      expect(await repo.setArchived(kept.id, NOW, NOW)).toBe(true)
      expect(await repo.softDelete(kept2.id, NOW)).toBe(true)
    })
  })

  eachStore('due, earliest and claim ignore a row that has deleted_at set but is still active', async (env) => {
    await withRawDb(env, async (db, repo) => {
      const alarm = alarmAt({ schedule: once, nextRunAt: NOW })
      const visible = alarmAt({ schedule: once, nextRunAt: NOW + MINUTE })
      await repo.insert(alarm)
      await repo.insert(visible)
      await db.sql`update alarms set deleted_at = ${NOW} where id = ${alarm.id}`
      expect((await repo.due(NOW + 2 * MINUTE)).map((a) => a.id)).toEqual([visible.id])
      expect(await repo.earliest()).toBe(NOW + MINUTE)
      const claim = await repo.claim({
        alarmId: alarm.id,
        due: NOW,
        next: undefined,
        status: 'done',
        now: NOW,
        run: { id: newUlid(NOW), scheduledFor: NOW, late: false, skipped: 0, state: 'pending' },
      })
      expect(claim).toBeUndefined()
      expect(await repo.runs(alarm.id)).toEqual([])
      expect((await repo.list()).map((a) => a.id)).toEqual([visible.id])
    })
  })
})
