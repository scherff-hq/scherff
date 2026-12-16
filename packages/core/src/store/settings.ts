import { mirrorLevelSchema, modeSchema } from '@scherff/sdk'
import type { MirrorLevel, Mode, Ulid } from '@scherff/sdk'
import { z } from 'zod'
import type { Db } from './db'

export const givenStateSchema = z.object({ from: z.string().min(1), to: z.string().min(1), tree: z.string().min(1) })

export type GivenState = z.infer<typeof givenStateSchema>

function parseGiven(raw: string | undefined): GivenState | undefined {
  if (raw === undefined) return undefined
  try {
    const parsed = givenStateSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export interface SettingsRepo {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
  mode(): Promise<Mode>
  setMode(mode: Mode): Promise<void>
  mirror(): Promise<MirrorLevel>
  setMirror(level: MirrorLevel): Promise<void>
  syncOn(): Promise<boolean>
  setSyncOn(on: boolean): Promise<void>
  lastGiven(remoteKey: string): Promise<GivenState | undefined>
  setLastGiven(remoteKey: string, given: GivenState): Promise<void>
  isKeptOpen(conversationId: Ulid): Promise<boolean>
  keepOpen(conversationId: Ulid): Promise<void>
  autoAccept(conversationId: Ulid): Promise<boolean>
  setAutoAccept(conversationId: Ulid, on: boolean): Promise<void>
  readUpTo(conversationId: Ulid): Promise<Ulid | undefined>
  setReadUpTo(conversationId: Ulid, messageId: Ulid): Promise<boolean>
  setReadUpToMany(marks: { conversationId: Ulid; messageId: Ulid }[]): Promise<{ conversationId: Ulid; messageId: Ulid }[]>
}

function advanceRead(sql: Db['sql'], conversationId: string, messageId: string) {
  return sql<{ key: string }[]>`insert into settings (key, value) values (${`read.${conversationId}`}, ${messageId})
    on conflict (key) do update set value = excluded.value where settings.value < excluded.value returning key`
}

async function readUpToMany(db: Db, marks: { conversationId: Ulid; messageId: Ulid }[]): Promise<{ conversationId: Ulid; messageId: Ulid }[]> {
  const newest = new Map<string, string>()
  for (const mark of marks) if ((newest.get(mark.conversationId) ?? '') < mark.messageId) newest.set(mark.conversationId, mark.messageId)
  return db.sql.begin(async (tx) => {
    const moved: { conversationId: string; messageId: string }[] = []
    for (const [conversationId, messageId] of newest) {
      const rows = await advanceRead(tx, conversationId, messageId)
      if (rows.length > 0) moved.push({ conversationId, messageId })
    }
    return moved
  })
}

export function settingsRepo(db: Db): SettingsRepo {
  const { sql } = db
  const get = async (key: string) => {
    const rows = await sql<{ value: string }[]>`select value from settings where key = ${key}`
    return rows[0]?.value
  }
  const set = async (key: string, value: string) => {
    await sql`insert into settings (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`
  }
  const remove = async (key: string) => {
    await sql`delete from settings where key = ${key}`
  }
  return {
    get,
    set,
    remove,
    async mode() {
      return modeSchema.catch('desk').parse(await get('mode'))
    },
    setMode: (mode) => set('mode', mode),
    async mirror() {
      return mirrorLevelSchema.catch('summary').parse(await get('mirror'))
    },
    setMirror: (level) => set('mirror', level),
    async syncOn() {
      return (await get('sync')) !== 'off'
    },
    setSyncOn: (on) => set('sync', on ? 'on' : 'off'),
    async lastGiven(remoteKey) {
      return parseGiven(await get(`lastGiven.${remoteKey}`))
    },
    setLastGiven: (remoteKey, given) => set(`lastGiven.${remoteKey}`, JSON.stringify(given)),
    async isKeptOpen(conversationId) {
      const rows = await sql<{ present: number }[]>`select 1 as present from keep_open where conversation_id = ${conversationId}`
      return rows.length > 0
    },
    async keepOpen(conversationId) {
      await sql`insert into keep_open (conversation_id) values (${conversationId}) on conflict (conversation_id) do nothing`
    },
    async autoAccept(conversationId) {
      return (await get(`autoAccept.${conversationId}`)) === 'on'
    },
    setAutoAccept: (conversationId, on) => (on ? set(`autoAccept.${conversationId}`, 'on') : remove(`autoAccept.${conversationId}`)),
    readUpTo: (conversationId) => get(`read.${conversationId}`),
    async setReadUpTo(conversationId, messageId) {
      const rows = await advanceRead(sql, conversationId, messageId)
      return rows.length > 0
    },
    setReadUpToMany: (marks) => readUpToMany(db, marks),
  }
}
