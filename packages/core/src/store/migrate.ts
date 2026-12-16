import { num, protectFiles } from './db'
import type { Db } from './db'
import type { Dialect } from './dialect'

function laterMigrations(): string[][] {
  return [
    [
      `create table held_entries (
        id text primary key, conversation_id text not null references conversations (id),
        message_id text, text text not null)`,
      'create index held_entries_conversation on held_entries (conversation_id, id)',
      `create table held_state (
        conversation_id text primary key references conversations (id), message_id text, stalled integer not null)`,
    ],
    [
      `create table interactions (
        id text primary key, kind text not null, machine_id text not null, tag text not null,
        conversation_id text not null references conversations (id), state text not null,
        data text not null, created_at bigint not null)`,
      'create index interactions_session on interactions (machine_id, tag, kind)',
    ],
    ['alter table conversations add column title_source text', 'alter table conversations add column rolled_from text'],
    [
      `create table adapter_kv (
        adapter text not null, key text not null, value text not null, updated_at bigint not null,
        primary key (adapter, key))`,
    ],
    ['alter table messages add column origin text'],
    ['alter table messages add column delivery text'],
    [
      `create table alarms (
        id text primary key, title text not null, status text not null, target_kind text not null,
        conversation_id text references conversations (id), machine_id text, cwd text, provider text,
        account_id text, session_name text, prompt text not null, schedule_kind text not null,
        run_at bigint, cron text, timezone text, next_run_at bigint, notify_on_fire integer not null,
        created_by_kind text not null, created_by_conversation_id text, created_via text not null,
        consecutive_failures integer not null, created_at bigint not null, updated_at bigint not null)`,
      'create index alarms_due on alarms (status, next_run_at)',
      'create index alarms_conversation on alarms (conversation_id)',
      `create table alarm_runs (
        id text primary key, alarm_id text not null references alarms (id) on delete cascade,
        scheduled_for bigint not null, fired_at bigint not null, state text not null, late integer not null,
        skipped integer not null, conversation_id text, machine_id text, delivered_at bigint,
        error_code text, error_params text, unique (alarm_id, scheduled_for))`,
      'create index alarm_runs_open on alarm_runs (state, machine_id)',
    ],
    ['alter table alarms add column request_key text', 'create unique index alarms_request_key on alarms (request_key)'],
    ['alter table alarms add column dedup_key text', "create unique index alarms_dedup_live on alarms (dedup_key) where status in ('active', 'paused')"],
    [
      'create table toolkit_tokens (machine_id text primary key, token_hash text not null, created_at bigint not null)',
      'create unique index toolkit_tokens_hash on toolkit_tokens (token_hash)',
    ],
    [
      `update messages set delivery = 'read' where delivery = 'delivered' and author = '{"kind":"user"}'`,
      `create index messages_delivered on messages (conversation_id) where delivery = 'delivered'`,
    ],
    [
      'alter table alarms add column archived_at bigint',
      'alter table alarms add column deleted_at bigint',
      'create index alarms_visible on alarms (archived_at) where deleted_at is null',
    ],
  ]
}

function migrations(dialect: Dialect): string[][] {
  return [
    [
      'create table settings (key text primary key, value text not null)',
      'create table keep_open (conversation_id text primary key)',
      `create table conversations (
        id text primary key, kind text not null, title text not null, status text not null,
        machine_id text, cwd text, session_id text, provider text, plugin text,
        created_at bigint not null, updated_at bigint not null)`,
      'create index conversations_session on conversations (machine_id, session_id)',
      `create table messages (
        id text primary key, conversation_id text not null references conversations (id),
        author text not null, blocks text not null, actions text not null, notify integer not null,
        reply_to text, edited_at bigint, deleted_at bigint, created_at bigint not null)`,
      'create index messages_conversation on messages (conversation_id, id)',
      'create index messages_created on messages (created_at)',
      `create table actions (
        id text primary key, conversation_id text not null, message_id text not null,
        action text not null, label text not null)`,
      'create index actions_message on actions (message_id)',
      `create table events (seq ${dialect.identity}, at bigint not null, type text not null, data text not null)`,
      'create index events_at on events (at)',
      `create table refs (
        adapter text not null, kind text not null, core_id text not null, external_id text not null,
        primary key (adapter, kind, core_id))`,
      'create unique index refs_external on refs (adapter, kind, external_id)',
      'create table files (id text primary key, name text not null, size bigint not null, mime text not null, created_at bigint not null)',
    ],
    [
      `create table machines (
        id text primary key, name text not null unique, token_hash text not null, created_at bigint not null)`,
    ],
    [
      `create table conversation_tags (
        machine_id text not null, tag text not null, conversation_id text not null references conversations (id),
        primary key (machine_id, tag))`,
      `create table machine_sessions (
        session_id text primary key, machine_id text not null, cwd text not null, branch text, remote text,
        at bigint, handed_off integer not null, account text)`,
    ],
    ...laterMigrations(),
  ]
}

export async function migrate(db: Db): Promise<void> {
  const { sql } = db
  await sql.unsafe('create table if not exists schema_version (version integer not null)')
  const rows = await sql<{ version: unknown }[]>`select max(version) as version from schema_version`
  const current = rows[0]?.version === null || rows[0]?.version === undefined ? 0 : num(rows[0].version)
  const steps = migrations(db.dialect)
  for (let version = current + 1; version <= steps.length; version++) {
    await sql.begin(async (tx) => {
      for (const statement of steps[version - 1] ?? []) await tx.unsafe(statement)
      await tx`insert into schema_version (version) values (${version})`
    })
  }
  protectFiles(db)
}
