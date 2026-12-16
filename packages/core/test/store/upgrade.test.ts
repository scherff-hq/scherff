import { describe, expect } from 'bun:test'
import { newUlid } from '../../src/index'
import type { Alarm } from '../../src/index'
import { openDb } from '../../src/store/db'
import type { Db } from '../../src/store/db'
import { migrate } from '../../src/store/migrate'
import { rig } from '../support/helpers'
import type { StoreEnv } from '../support/stores'
import { eachStore } from '../support/stores'

const NOW = 1_700_000_000_000
const session = { kind: 'session' as const, title: 'one', machineId: 'mac', cwd: '/work', sessionId: 's-1', provider: 'claude' }
const text = [{ type: 'markdown' as const, text: 'hi' }]

function alarm(): Alarm {
  return {
    id: newUlid(NOW),
    title: 'nightly',
    status: 'active',
    target: { kind: 'session', machineId: 'laptop', cwd: '/work', provider: 'claude' },
    prompt: 'run',
    schedule: { kind: 'cron', cron: '0 3 * * *', timezone: 'UTC' },
    nextRunAt: NOW + 60_000,
    notifyOnFire: true,
    createdBy: { kind: 'user' },
    createdVia: 'web',
    consecutiveFailures: 0,
    createdAt: NOW,
    updatedAt: NOW,
  }
}

async function topVersion(db: Db): Promise<number> {
  const rows = (await db.sql`select max(version) as version from schema_version`) as { version: unknown }[]
  return Number(rows[0]?.version)
}

async function versions(db: Db): Promise<number[]> {
  const rows = (await db.sql`select version from schema_version order by version`) as { version: unknown }[]
  return rows.map((r) => Number(r.version))
}

async function indexes(env: StoreEnv, db: Db): Promise<string[]> {
  const rows = (
    env.kind === 'sqlite'
      ? await db.sql`select name from sqlite_master where type = 'index' and name in ('messages_delivered', 'alarms_visible')`
      : await db.sql`select indexname as name from pg_indexes where indexname in ('messages_delivered', 'alarms_visible')`
  ) as { name: string }[]
  return rows.map((r) => r.name).sort()
}

async function rewindToPreviousRelease(db: Db): Promise<number> {
  const { sql } = db
  await sql.unsafe('drop index alarms_visible')
  await sql.unsafe('alter table alarms drop column archived_at')
  await sql.unsafe('alter table alarms drop column deleted_at')
  await sql.unsafe('drop index messages_delivered')
  await sql.unsafe('delete from schema_version where version > (select max(version) - 2 from schema_version)')
  return topVersion(db)
}

describe('schema upgrade', () => {
  eachStore('a database at the previous release schema gets the read step and then the alarm archive step once each', async (env) => {
    const { records, store } = await rig(env)
    const db = await openDb(env.url, env.home)
    try {
      const c = await records.openConversation(session)
      const owner = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'delivered' })
      const stored = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'stored' })
      const kept = alarm()
      await store.alarms.insert(kept)
      await db.sql`update messages set delivery = 'delivered' where id = ${owner.id}`
      const previous = await rewindToPreviousRelease(db)
      expect(await indexes(env, db)).toEqual([])
      const events = (await store.events.after(0, 10_000)).length
      await migrate(db)
      expect(await topVersion(db)).toBe(previous + 2)
      expect((await versions(db)).slice(-2)).toEqual([previous + 1, previous + 2])
      expect(await indexes(env, db)).toEqual(['alarms_visible', 'messages_delivered'])
      expect((await store.messages.get(owner.id))?.delivery).toBe('read')
      expect((await store.messages.get(stored.id))?.delivery).toBe('stored')
      expect((await store.events.after(0, 10_000)).length).toBe(events)
      const rows = (await db.sql`select id, archived_at, deleted_at from alarms`) as { id: string; archived_at: unknown; deleted_at: unknown }[]
      expect(rows).toEqual([{ id: kept.id, archived_at: null, deleted_at: null }])
      const later = await records.createMessage({ conversationId: c.id, author: { kind: 'user' }, blocks: text, delivery: 'delivered' })
      await db.sql`update messages set delivery = 'delivered' where id = ${later.id}`
      await migrate(db)
      expect(await topVersion(db)).toBe(previous + 2)
      expect((await store.messages.get(later.id))?.delivery).toBe('delivered')
      expect(await store.alarms.setArchived(kept.id, NOW, NOW)).toBe(true)
    } finally {
      await db.sql.close()
    }
  })

  eachStore('a fresh database runs every step once with distinct versions and has both new indexes', async (env) => {
    const db = await openDb(env.url, env.home)
    try {
      await migrate(db)
      const all = await versions(db)
      expect(all).toEqual(all.map((_, i) => i + 1))
      expect(await indexes(env, db)).toEqual(['alarms_visible', 'messages_delivered'])
      expect(await db.sql`select archived_at, deleted_at from alarms`).toEqual([])
    } finally {
      await db.sql.close()
    }
  })
})
