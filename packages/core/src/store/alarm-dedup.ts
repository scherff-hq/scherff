import type { Ulid } from '@scherff/sdk'
import type { Db } from './db'
import { dedupKey, normalisePrompt, sameSchedule, sameTarget } from './alarm-identity'
import type { Alarm, AlarmTarget } from './alarms'

async function rootOf(db: Db, id: Ulid): Promise<Ulid> {
  const seen = new Set<string>()
  let current = id
  while (!seen.has(current)) {
    seen.add(current)
    const rows = await db.sql<{ rolled_from: string | null }[]>`select rolled_from from conversations where id = ${current}`
    const parent = rows[0]?.rolled_from
    if (parent === null || parent === undefined) break
    current = parent
  }
  return current
}

async function rooted(db: Db, alarm: Alarm): Promise<Alarm> {
  const { target } = alarm
  if (target.kind !== 'conversation') return alarm
  const next: AlarmTarget = { kind: 'conversation', conversationId: await rootOf(db, target.conversationId) }
  return { ...alarm, target: next }
}

export async function dedupKeyOf(db: Db, alarm: Alarm): Promise<string> {
  return dedupKey(await rooted(db, alarm))
}

export async function findTwin(db: Db, alarm: Alarm, candidates: Alarm[]): Promise<Alarm | undefined> {
  const mine = await rooted(db, alarm)
  const prompt = normalisePrompt(alarm.prompt)
  for (const candidate of candidates) {
    const theirs = await rooted(db, candidate)
    if (normalisePrompt(theirs.prompt) === prompt && sameTarget(theirs.target, mine.target) && sameSchedule(theirs.schedule, mine.schedule)) return candidate
  }
  return undefined
}
