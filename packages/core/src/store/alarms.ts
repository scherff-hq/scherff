import type { AlarmRunState, AlarmStatus } from '@scherff/protocol'
import { alarmLimitsPatchSchema, noticeParamsSchema } from '@scherff/sdk'
import type { AlarmLimitsPatch, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import type { AlarmSchedule } from '../alarms/schedule'
import { dedupKeyOf, findTwin } from './alarm-dedup'
import { targetColumns } from './alarm-identity'
import { flag, num, optNum, optStr } from './db'
import type { Db } from './db'

export type AlarmTarget =
  | { kind: 'conversation'; conversationId: Ulid }
  | { kind: 'session'; machineId: string; cwd: string; provider: string; accountId?: string; sessionName?: string }

export type AlarmCreator = { kind: 'user' } | { kind: 'session'; conversationId: Ulid }

export interface Alarm {
  id: Ulid
  title: string
  status: AlarmStatus
  target: AlarmTarget
  prompt: string
  schedule: AlarmSchedule
  nextRunAt?: number
  notifyOnFire: boolean
  createdBy: AlarmCreator
  createdVia: string
  requestKey?: string
  consecutiveFailures: number
  createdAt: number
  updatedAt: number
}

export interface AlarmRun {
  id: Ulid
  alarmId: Ulid
  scheduledFor: number
  firedAt: number
  state: AlarmRunState
  late: boolean
  skipped: number
  conversationId?: Ulid
  machineId?: string
  deliveredAt?: number
  errorCode?: NoticeCode
  errorParams?: NoticeParams
}

export interface AlarmClaim {
  alarmId: Ulid
  due: number
  next: number | undefined
  status: 'active' | 'done'
  now: number
  run: Pick<AlarmRun, 'id' | 'scheduledFor' | 'late' | 'skipped' | 'state'>
}

export type RunPatch = Partial<Pick<AlarmRun, 'state' | 'conversationId' | 'machineId' | 'deliveredAt' | 'errorCode' | 'errorParams'>>

export interface AlarmRepo {
  insert(alarm: Alarm): Promise<void>
  get(id: Ulid): Promise<Alarm | undefined>
  byRequestKey(key: string): Promise<Alarm | undefined>
  findDuplicate(alarm: Alarm): Promise<Alarm | undefined>
  list(): Promise<Alarm[]>
  due(now: number): Promise<Alarm[]>
  earliest(): Promise<number | undefined>
  setStatus(id: Ulid, status: AlarmStatus, nextRunAt: number | undefined, now: number): Promise<boolean>
  setFailures(id: Ulid, count: number, now: number): Promise<void>
  remove(id: Ulid): Promise<boolean>
  countLive(): Promise<number>
  countLiveBy(conversationIds: Ulid[]): Promise<number>
  keepsOpen(conversationIds: Ulid[]): Promise<boolean>
  claim(claim: AlarmClaim): Promise<AlarmRun | undefined>
  runs(alarmId: Ulid): Promise<AlarmRun[]>
  latestRun(alarmId: Ulid): Promise<AlarmRun | undefined>
  latestRuns(): Promise<Map<Ulid, AlarmRun>>
  openRuns(states: AlarmRunState[]): Promise<AlarmRun[]>
  moveRun(id: Ulid, from: AlarmRunState[], patch: RunPatch): Promise<boolean>
  supersedeOpen(alarmId: Ulid): Promise<number>
  cancelForMachine(machineId: string, now: number): Promise<number>
  takeRevoked(): Promise<{ machineId: string; count: number }[]>
  limitOverrides(): Promise<AlarmLimitsPatch>
  setLimitOverrides(overrides: AlarmLimitsPatch): Promise<void>
}

interface AlarmRow {
  id: string
  title: string
  status: string
  target_kind: string
  conversation_id: string | null
  machine_id: string | null
  cwd: string | null
  provider: string | null
  account_id: string | null
  session_name: string | null
  prompt: string
  schedule_kind: string
  run_at: unknown
  cron: string | null
  timezone: string | null
  next_run_at: unknown
  notify_on_fire: unknown
  created_by_kind: string
  created_by_conversation_id: string | null
  created_via: string
  request_key: string | null
  consecutive_failures: unknown
  created_at: unknown
  updated_at: unknown
}

interface RunRow {
  id: string
  alarm_id: string
  scheduled_for: unknown
  fired_at: unknown
  state: string
  late: unknown
  skipped: unknown
  conversation_id: string | null
  machine_id: string | null
  delivered_at: unknown
  error_code: string | null
  error_params: string | null
}

export const ALARM_LIMITS_KEY = 'alarms.limits'
const ALARM_REVOKED_PREFIX = 'alarms.revoked.'

const LIVE = ['active', 'paused']
const OPEN_RUN_STATES = ['pending', 'waiting']

function required(value: string | null, what: string): string {
  if (value === null) throw new Error(`alarm row is missing ${what}`)
  return value
}

function targetOf(row: AlarmRow): AlarmTarget {
  if (row.target_kind === 'conversation') return { kind: 'conversation', conversationId: required(row.conversation_id, 'conversation_id') }
  if (row.target_kind !== 'session') throw new Error(`unknown alarm target kind ${row.target_kind}`)
  const accountId = optStr(row.account_id)
  const sessionName = optStr(row.session_name)
  return {
    kind: 'session',
    machineId: required(row.machine_id, 'machine_id'),
    cwd: required(row.cwd, 'cwd'),
    provider: required(row.provider, 'provider'),
    ...(accountId === undefined ? {} : { accountId }),
    ...(sessionName === undefined ? {} : { sessionName }),
  }
}

function scheduleOf(row: AlarmRow): AlarmSchedule {
  const timezone = optStr(row.timezone)
  if (row.schedule_kind === 'once') {
    const runAt = optNum(row.run_at)
    if (runAt === undefined) throw new Error('alarm row is missing run_at')
    return { kind: 'once', runAt, ...(timezone === undefined ? {} : { timezone }) }
  }
  if (row.schedule_kind !== 'cron') throw new Error(`unknown alarm schedule kind ${row.schedule_kind}`)
  return { kind: 'cron', cron: required(row.cron, 'cron'), timezone: required(row.timezone, 'timezone') }
}

function creatorOf(row: AlarmRow): AlarmCreator {
  if (row.created_by_kind === 'user') return { kind: 'user' }
  if (row.created_by_kind !== 'session') throw new Error(`unknown alarm creator kind ${row.created_by_kind}`)
  return { kind: 'session', conversationId: required(row.created_by_conversation_id, 'created_by_conversation_id') }
}

function alarmOf(row: AlarmRow): Alarm {
  const nextRunAt = optNum(row.next_run_at)
  const requestKey = optStr(row.request_key)
  return {
    id: row.id,
    title: row.title,
    status: row.status as AlarmStatus,
    target: targetOf(row),
    prompt: row.prompt,
    schedule: scheduleOf(row),
    notifyOnFire: flag(row.notify_on_fire),
    createdBy: creatorOf(row),
    createdVia: row.created_via,
    consecutiveFailures: num(row.consecutive_failures),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    ...(nextRunAt === undefined ? {} : { nextRunAt }),
    ...(requestKey === undefined ? {} : { requestKey }),
  }
}

function runOf(row: RunRow): AlarmRun {
  const conversationId = optStr(row.conversation_id)
  const machineId = optStr(row.machine_id)
  const deliveredAt = optNum(row.delivered_at)
  const errorCode = optStr(row.error_code)
  const errorParams = row.error_params === null ? undefined : noticeParamsSchema.parse(JSON.parse(row.error_params))
  return {
    id: row.id,
    alarmId: row.alarm_id,
    scheduledFor: num(row.scheduled_for),
    firedAt: num(row.fired_at),
    state: row.state as AlarmRunState,
    late: flag(row.late),
    skipped: num(row.skipped),
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(machineId === undefined ? {} : { machineId }),
    ...(deliveredAt === undefined ? {} : { deliveredAt }),
    ...(errorCode === undefined ? {} : { errorCode: errorCode as NoticeCode }),
    ...(errorParams === undefined ? {} : { errorParams }),
  }
}

export async function readLimitOverrides(db: Db): Promise<AlarmLimitsPatch> {
  const rows = await db.sql<{ value: string }[]>`select value from settings where key = ${ALARM_LIMITS_KEY}`
  const row = rows[0]
  if (row === undefined) return {}
  return alarmLimitsPatchSchema.parse(JSON.parse(row.value))
}

type AlarmRows = Pick<
  AlarmRepo,
  | 'insert'
  | 'get'
  | 'byRequestKey'
  | 'findDuplicate'
  | 'list'
  | 'due'
  | 'earliest'
  | 'setStatus'
  | 'setFailures'
  | 'remove'
  | 'countLive'
  | 'countLiveBy'
  | 'keepsOpen'
>
type RunRows = Pick<AlarmRepo, 'claim' | 'runs' | 'latestRun' | 'latestRuns' | 'openRuns' | 'moveRun' | 'supersedeOpen' | 'cancelForMachine' | 'takeRevoked'>
type LimitRows = Pick<AlarmRepo, 'limitOverrides' | 'setLimitOverrides'>

async function insertAlarm(db: Db, alarm: Alarm): Promise<void> {
  const { sql } = db
  const [conversationId, machineId, cwd, provider, accountId, sessionName] = targetColumns(alarm.target)
  const s = alarm.schedule
  await sql`insert into alarms (id, title, status, target_kind, conversation_id, machine_id, cwd, provider, account_id, session_name, prompt,
        schedule_kind, run_at, cron, timezone, next_run_at, notify_on_fire, created_by_kind, created_by_conversation_id, created_via,
        request_key, dedup_key, consecutive_failures, created_at, updated_at)
      values (${alarm.id}, ${alarm.title}, ${alarm.status}, ${alarm.target.kind}, ${conversationId},
        ${machineId}, ${cwd}, ${provider}, ${accountId}, ${sessionName}, ${alarm.prompt},
        ${s.kind}, ${s.kind === 'once' ? s.runAt : null}, ${s.kind === 'cron' ? s.cron : null}, ${s.timezone ?? null},
        ${alarm.nextRunAt ?? null}, ${alarm.notifyOnFire ? 1 : 0}, ${alarm.createdBy.kind},
        ${alarm.createdBy.kind === 'session' ? alarm.createdBy.conversationId : null}, ${alarm.createdVia},
        ${alarm.requestKey ?? null}, ${await dedupKeyOf(db, alarm)}, ${alarm.consecutiveFailures}, ${alarm.createdAt}, ${alarm.updatedAt})`
}

async function moveRun(db: Db, id: Ulid, from: AlarmRunState[], patch: RunPatch): Promise<boolean> {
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

async function cancelForMachine(db: Db, machineId: string, now: number): Promise<number> {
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

async function takeRevoked(db: Db): Promise<{ machineId: string; count: number }[]> {
  const rows = await db.sql<{ key: string; value: string }[]>`delete from settings where key like ${`${ALARM_REVOKED_PREFIX}%`} returning key, value`
  return rows.map((row) => ({ machineId: row.key.slice(ALARM_REVOKED_PREFIX.length), count: Number(row.value) }))
}

function alarmRows(db: Db): AlarmRows {
  const { sql } = db
  return {
    insert: (alarm) => insertAlarm(db, alarm),
    async get(id) {
      const rows = await sql<AlarmRow[]>`select * from alarms where id = ${id}`
      const row = rows[0]
      return row === undefined ? undefined : alarmOf(row)
    },
    async byRequestKey(key) {
      const row = (await sql<AlarmRow[]>`select * from alarms where request_key = ${key}`)[0]
      return row === undefined ? undefined : alarmOf(row)
    },
    async findDuplicate(alarm) {
      const rows = await sql<AlarmRow[]>`select * from alarms where status in ${sql(LIVE)} order by created_at, id`
      return findTwin(db, alarm, rows.map(alarmOf))
    },
    async list() {
      const rows = await sql<AlarmRow[]>`select * from alarms order by created_at, id`
      return rows.map(alarmOf)
    },
    async due(now) {
      const rows = await sql<AlarmRow[]>`select * from alarms where status = 'active' and next_run_at <= cast(${now} as bigint) order by next_run_at, id`
      return rows.map(alarmOf)
    },
    async earliest() {
      const rows = await sql<{ at: unknown }[]>`select min(next_run_at) as at from alarms where status = 'active'`
      return optNum(rows[0]?.at)
    },
    async setStatus(id, status, nextRunAt, now) {
      const rows = await sql<{ id: string }[]>`update alarms set status = ${status}, next_run_at = ${nextRunAt ?? null}, updated_at = ${now}
        where id = ${id} returning id`
      return rows.length > 0
    },
    async setFailures(id, count, now) {
      await sql`update alarms set consecutive_failures = ${count}, updated_at = ${now} where id = ${id}`
    },
    async remove(id) {
      const rows = await sql<{ id: string }[]>`delete from alarms where id = ${id} returning id`
      return rows.length > 0
    },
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

function runRows(db: Db): RunRows {
  const { sql } = db
  return {
    async claim(claim) {
      return sql.begin(async (tx) => {
        const moved = await tx<{ id: string }[]>`update alarms set status = ${claim.status}, next_run_at = ${claim.next ?? null}, updated_at = ${claim.now}
          where id = ${claim.alarmId} and status = 'active' and next_run_at = cast(${claim.due} as bigint) returning id`
        if (moved.length === 0) return undefined
        const waiting = await tx<{ id: string; skipped: unknown }[]>`update alarm_runs set state = 'superseded'
          where alarm_id = ${claim.alarmId} and state = 'waiting' returning id, skipped`
        const skipped = waiting.reduce((sum, w) => sum + num(w.skipped) + 1, claim.run.skipped)
        await tx`insert into alarm_runs (id, alarm_id, scheduled_for, fired_at, state, late, skipped)
          values (${claim.run.id}, ${claim.alarmId}, ${claim.run.scheduledFor}, ${claim.now}, ${claim.run.state}, ${claim.run.late ? 1 : 0}, ${skipped})`
        return {
          id: claim.run.id,
          alarmId: claim.alarmId,
          scheduledFor: claim.run.scheduledFor,
          firedAt: claim.now,
          state: claim.run.state,
          late: claim.run.late,
          skipped,
        }
      })
    },
    async runs(alarmId) {
      const rows = await sql<RunRow[]>`select * from alarm_runs where alarm_id = ${alarmId} order by scheduled_for, id`
      return rows.map(runOf)
    },
    async latestRun(alarmId) {
      const rows = await sql<RunRow[]>`select * from alarm_runs where alarm_id = ${alarmId} order by scheduled_for desc, id desc limit 1`
      const row = rows[0]
      return row === undefined ? undefined : runOf(row)
    },
    async latestRuns() {
      const rows = await sql<RunRow[]>`select r.* from alarm_runs r
        inner join (select alarm_id, max(scheduled_for) as newest from alarm_runs group by alarm_id) m
        on m.alarm_id = r.alarm_id and m.newest = r.scheduled_for`
      return new Map(rows.map((row) => [row.alarm_id, runOf(row)]))
    },
    async openRuns(states) {
      if (states.length === 0) return []
      const rows = await sql<RunRow[]>`select * from alarm_runs where state in ${sql(states)} order by scheduled_for, id`
      return rows.map(runOf)
    },
    moveRun: (id, from, patch) => moveRun(db, id, from, patch),
    async supersedeOpen(alarmId) {
      const rows = await sql<{ id: string }[]>`update alarm_runs set state = 'superseded'
        where alarm_id = ${alarmId} and state in ${sql(OPEN_RUN_STATES)} returning id`
      return rows.length
    },
    cancelForMachine: (machineId, now) => cancelForMachine(db, machineId, now),
    takeRevoked: () => takeRevoked(db),
  }
}

function limitRows(db: Db): LimitRows {
  const { sql } = db
  return {
    limitOverrides: () => readLimitOverrides(db),
    async setLimitOverrides(overrides) {
      const kept = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== null && value !== undefined))
      if (Object.keys(kept).length === 0) {
        await sql`delete from settings where key = ${ALARM_LIMITS_KEY}`
        return
      }
      await sql`insert into settings (key, value) values (${ALARM_LIMITS_KEY}, ${JSON.stringify(kept)})
        on conflict (key) do update set value = excluded.value`
    },
  }
}

export function alarmRepo(db: Db): AlarmRepo {
  return { ...alarmRows(db), ...runRows(db), ...limitRows(db) }
}
