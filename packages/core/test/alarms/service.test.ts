import { expect } from 'bun:test'
import { ALARM_PROMPT_MAX, ALARM_TITLE_MAX } from '@scherff/protocol'
import { alarmEntrySchema } from '@scherff/sdk'
import type { Ulid } from '@scherff/sdk'
import { alarmsConfigSchema, ControlChat, limitsOf, newUlid } from '../../src/index'
import type { Alarm, AlarmsConfig } from '../../src/index'
import type { Refusal } from '../../src/input/common'
import { alarmEntries } from '../../src/alarms/entries'
import { AlarmService } from '../../src/alarms/service'
import type { AlarmCaller, AlarmCreate } from '../../src/alarms/service'
import { controlRig, live } from '../control/support'
import type { ControlRig } from '../control/support'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const user: AlarmCaller = { kind: 'user', via: 'web' }
const once: AlarmCreate['when'] = { in: '30m' }

interface Setup {
  r: ControlRig
  service: AlarmService
  changed: number[]
  session: Ulid
  config: AlarmsConfig
}

async function setup(env: StoreEnv, over: Partial<Record<string, unknown>> = {}): Promise<Setup> {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1')], favorites: [{ label: 'demo', path: '/w/demo' }] })
  await r.up('srv', { favorites: [{ label: 'api', path: '/srv/api' }] })
  const config = alarmsConfigSchema.parse({ timezone: 'UTC', ...over })
  const changed: number[] = []
  const service = new AlarmService({
    store: r.store,
    clock: env.clock,
    config,
    limits: () => Promise.resolve(limitsOf(config)),
    links: r.links,
    machines: () => Promise.resolve(r.machines),
    chat: new ControlChat(r.store, r.records),
    locale: 'en',
    accountFor: () => Promise.resolve('acc-1'),
    changed: () => changed.push(env.clock.now()),
  })
  const session = r.directory.get('t1@mac')?.conversationId
  if (session === undefined) throw new Error('session conversation missing')
  return { r, service, changed, session, config }
}

const conversationAlarm = (conversationId: Ulid, prompt = 'check the build'): AlarmCreate => ({
  when: once,
  prompt,
  target: { kind: 'conversation', conversationId },
})

async function successor(r: ControlRig, from: Ulid, title: string, now: number): Promise<Ulid> {
  const id = newUlid(now)
  await r.store.conversations.create({ id, kind: 'session', title, status: 'open', machineId: 'mac', rolledFrom: from, createdAt: now, updatedAt: now })
  return id
}

function ok<T extends object>(value: T | Refusal): T {
  if ('code' in value) throw new Error(`refused ${value.code}`)
  return value
}

function due(alarm: Alarm): number {
  if (alarm.nextRunAt === undefined) throw new Error('alarm has no next run')
  return alarm.nextRunAt
}

eachStore('user creates a conversation alarm', async (env) => {
  const { r, service, changed, session } = await setup(env)
  const alarm = ok(await service.create(user, conversationAlarm(session)))
  expect(alarm).toMatchObject({
    status: 'active',
    prompt: 'check the build',
    target: { kind: 'conversation', conversationId: session },
    createdBy: { kind: 'user' },
    createdVia: 'web',
    notifyOnFire: true,
    nextRunAt: env.clock.now() + 30 * 60_000,
  })
  expect(await r.store.alarms.get(alarm.id)).toEqual(alarm)
  expect(changed.length).toBe(1)
})

eachStore('user self target refuses alarm_target_required', async (env) => {
  const { service } = await setup(env)
  expect(await service.create(user, { when: once, prompt: 'x', target: { kind: 'self' } })).toEqual({ ok: false, code: 'alarm_target_required' })
  expect(await service.create(user, { when: once, prompt: 'x', target: { kind: 'new', cwd: '/w/demo' } })).toEqual({
    ok: false,
    code: 'alarm_target_required',
  })
})

eachStore('session creates an alarm on another machine and folder', async (env) => {
  const { service, session } = await setup(env)
  const alarm = ok(
    await service.create(
      { kind: 'session', conversationId: session },
      { when: once, prompt: 'deploy', target: { kind: 'new', machineId: 'srv', cwd: '/elsewhere' } },
    ),
  )
  expect(alarm.target).toEqual({ kind: 'session', machineId: 'srv', cwd: '/elsewhere', provider: 'claude', accountId: 'acc-1' })
  expect(alarm.createdBy).toEqual({ kind: 'session', conversationId: session })
})

eachStore('a session cannot pick an API account for a new session alarm but the user can', async (env) => {
  const { r, service, session } = await setup(env)
  await r.down('srv')
  await r.up('srv', {
    favorites: [{ label: 'api', path: '/srv/api' }],
    accounts: [
      { id: 'default', isDefault: true },
      { id: 'api1', isDefault: false, label: 'Work key', api: { kind: 'anthropic', models: [] } },
    ],
  })
  const target = { kind: 'new' as const, machineId: 'srv', cwd: '/elsewhere', accountId: 'api1' }
  expect(await service.create({ kind: 'session', conversationId: session }, { when: once, prompt: 'x', target })).toEqual({ ok: false, code: 'action_stale' })
  expect(ok(await service.create(user, { when: once, prompt: 'x', target })).target).toMatchObject({ accountId: 'api1' })
})

eachStore('session self target and own machine default', async (env) => {
  const { service, session } = await setup(env)
  const caller: AlarmCaller = { kind: 'session', conversationId: session }
  const self = ok(await service.create(caller, { when: once, prompt: 'x', target: { kind: 'self' } }))
  expect(self.target).toEqual({ kind: 'conversation', conversationId: session })
  const fresh = ok(await service.create(caller, { when: once, prompt: 'x', target: { kind: 'new', cwd: '/w/demo' } }))
  expect(fresh.target).toMatchObject({ kind: 'session', machineId: 'mac', accountId: 'acc-1' })
})

eachStore('folder label resolves to its path', async (env) => {
  const { service } = await setup(env)
  const alarm = ok(await service.create(user, { when: once, prompt: 'x', target: { kind: 'new', machineId: 'mac', cwd: 'demo' } }))
  expect(alarm.target).toMatchObject({ kind: 'session', cwd: '/w/demo' })
})

eachStore('unknown folder label refuses alarm_unknown_folder', async (env) => {
  const { service } = await setup(env)
  expect(await service.create(user, { when: once, prompt: 'x', target: { kind: 'new', machineId: 'mac', cwd: 'nothing' } })).toEqual({
    ok: false,
    code: 'alarm_unknown_folder',
  })
})

eachStore('unknown machine refuses no_machine', async (env) => {
  const { service } = await setup(env)
  expect(await service.create(user, { when: once, prompt: 'x', target: { kind: 'new', machineId: 'ghost', cwd: '/w' } })).toEqual({
    ok: false,
    code: 'no_machine',
  })
})

eachStore('offline machine leaves the account unset', async (env) => {
  const { r, service } = await setup(env)
  expect(r.links.isOnline('srv')).toBe(true)
  await r.down('srv')
  const alarm = ok(await service.create(user, { when: once, prompt: 'x', target: { kind: 'new', machineId: 'srv', cwd: '/srv/api' } }))
  expect(alarm.target).toEqual({ kind: 'session', machineId: 'srv', cwd: '/srv/api', provider: 'claude' })
})

eachStore('hub cap refuses alarm_limit_reached with the limit', async (env) => {
  const { service, session, config } = await setup(env, { maxActive: 2, maxActivePerSession: 2 })
  expect(config.maxActive).toBe(2)
  ok(await service.create(user, conversationAlarm(session, 'p1')))
  ok(await service.create(user, conversationAlarm(session, 'p2')))
  expect(await service.create(user, conversationAlarm(session, 'p3'))).toEqual({ ok: false, code: 'alarm_limit_reached', params: { limit: 2 } })
})

eachStore('per-session cap counts the rolled-over chain', async (env) => {
  const { r, service, session } = await setup(env, { maxActive: 10, maxActivePerSession: 2 })
  const next = await successor(r, session, 'b', env.clock.now())
  ok(await service.create({ kind: 'session', conversationId: session }, conversationAlarm(session, 'p1')))
  ok(await service.create({ kind: 'session', conversationId: next }, conversationAlarm(next, 'p2')))
  expect(await service.create({ kind: 'session', conversationId: next }, conversationAlarm(next, 'p3'))).toEqual({
    ok: false,
    code: 'alarm_limit_reached',
    params: { limit: 2 },
  })
  ok(await service.create(user, conversationAlarm(session, 'p4')))
})

eachStore('session sees only its chain alarms', async (env) => {
  const { r, service, session } = await setup(env)
  const next = await successor(r, session, 'b', env.clock.now())
  const other = await successor(r, newUlid(env.clock.now()), 'other', env.clock.now())
  const mine = ok(await service.create({ kind: 'session', conversationId: session }, conversationAlarm(session, 'p1')))
  env.clock.advance(1)
  const byUser = ok(await service.create(user, conversationAlarm(session, 'p2')))
  expect(ok(await service.list({ kind: 'session', conversationId: next })).map((a) => a.id)).toEqual([mine.id])
  expect(ok(await service.list(user)).map((a) => a.id)).toEqual([mine.id, byUser.id])
  expect(ok(await service.list({ kind: 'session', conversationId: other })).length).toBe(0)
  expect(await service.pause({ kind: 'session', conversationId: other }, mine.id)).toEqual({ ok: false, code: 'alarm_unknown' })
  expect(await service.pause({ kind: 'session', conversationId: next }, byUser.id)).toEqual({ ok: false, code: 'alarm_unknown' })
})

eachStore('find resolves a unique prefix and reports none and several', async (env) => {
  const { service, session } = await setup(env)
  const a = ok(await service.create(user, conversationAlarm(session, 'p1')))
  ok(await service.create(user, conversationAlarm(session, 'p2')))
  expect(ok(await service.find(user, a.id))).toEqual(a)
  expect(await service.find(user, 'zzzz-nothing')).toEqual({ ok: false, code: 'alarm_unknown' })
  expect(await service.find(user, '')).toEqual({ ok: false, code: 'alarm_ambiguous' })
})

eachStore('successor can cancel its predecessor alarm', async (env) => {
  const { r, service, session } = await setup(env)
  const next = await successor(r, session, 'b', env.clock.now())
  const alarm = ok(await service.create({ kind: 'session', conversationId: session }, conversationAlarm(session)))
  const cancelled = ok(await service.cancel({ kind: 'session', conversationId: next }, alarm.id))
  expect(cancelled.status).toBe('cancelled')
  expect(cancelled.nextRunAt).toBeUndefined()
})

eachStore('paused alarms count toward caps and resume re-checks them', async (env) => {
  const { service, session } = await setup(env, { maxActive: 2, maxActivePerSession: 2 })
  const a = ok(await service.create(user, conversationAlarm(session, 'p1')))
  ok(await service.create(user, conversationAlarm(session, 'p2')))
  ok(await service.pause(user, a.id))
  expect(await service.create(user, conversationAlarm(session, 'p3'))).toMatchObject({ ok: false, code: 'alarm_limit_reached' })
  expect(ok(await service.resume(user, a.id)).status).toBe('active')
})

eachStore('resume refuses when a lowered cap is exceeded', async (env) => {
  const { r, service, session, config } = await setup(env, { maxActive: 3, maxActivePerSession: 3 })
  const a = ok(await service.create(user, conversationAlarm(session, 'p1')))
  ok(await service.create(user, conversationAlarm(session, 'p2')))
  ok(await service.create(user, conversationAlarm(session, 'p3')))
  ok(await service.pause(user, a.id))
  const lowered = new AlarmService({
    store: r.store,
    clock: env.clock,
    config,
    limits: () => Promise.resolve({ ...limitsOf(config), maxActive: 2 }),
    links: r.links,
    machines: () => Promise.resolve(r.machines),
    chat: new ControlChat(r.store, r.records),
    locale: 'en',
    accountFor: () => Promise.resolve(undefined),
    changed: () => undefined,
  })
  expect(await lowered.resume(user, a.id)).toEqual({ ok: false, code: 'alarm_limit_reached', params: { limit: 2 } })
})

eachStore('resume refuses a one-shot whose time passed and recomputes a cron', async (env) => {
  const { service, session } = await setup(env)
  const once30 = ok(await service.create(user, conversationAlarm(session)))
  ok(await service.pause(user, once30.id))
  env.clock.advance(31 * 60_000)
  expect(await service.resume(user, once30.id)).toEqual({ ok: false, code: 'alarm_in_past' })
  const cron = ok(await service.create(user, { when: { cron: '0 * * * *' }, prompt: 'x', target: { kind: 'conversation', conversationId: session } }))
  ok(await service.pause(user, cron.id))
  env.clock.advance(5 * 3_600_000)
  const resumed = ok(await service.resume(user, cron.id))
  expect(resumed.nextRunAt).toBeGreaterThan(env.clock.now())
  expect(due(resumed) % 3_600_000).toBe(0)
})

eachStore('pause supersedes the waiting run', async (env) => {
  const { r, service, session } = await setup(env)
  const alarm = ok(await service.create(user, conversationAlarm(session)))
  const run = await r.store.alarms.claim({
    alarmId: alarm.id,
    due: due(alarm),
    next: undefined,
    status: 'done',
    now: env.clock.now(),
    run: { id: newUlid(env.clock.now()), scheduledFor: due(alarm), late: false, skipped: 0, state: 'waiting' },
  })
  expect(run).toBeDefined()
  await r.store.alarms.setStatus(alarm.id, 'active', alarm.nextRunAt, env.clock.now())
  const paused = ok(await service.pause(user, alarm.id))
  expect(paused.status).toBe('paused')
  expect(paused.nextRunAt).toBeUndefined()
  expect((await r.store.alarms.runs(alarm.id)).map((x) => x.state)).toEqual(['superseded'])
})

eachStore('delete of an active alarm refuses alarm_not_finished', async (env) => {
  const { r, service, session } = await setup(env)
  const alarm = ok(await service.create(user, conversationAlarm(session)))
  expect(await service.delete(user, alarm.id)).toEqual({ ok: false, code: 'alarm_not_finished' })
  ok(await service.cancel(user, alarm.id))
  ok(await service.delete(user, alarm.id))
  expect(await r.store.alarms.get(alarm.id)).toBeUndefined()
})

eachStore('disabled refuses everything with alarm_disabled', async (env) => {
  const { service, session } = await setup(env, { enabled: false })
  const refused = { ok: false as const, code: 'alarm_disabled' as const }
  const id = newUlid(env.clock.now())
  expect(await service.create(user, conversationAlarm(session))).toEqual(refused)
  expect(await service.list(user)).toEqual(refused)
  expect(await service.find(user, id)).toEqual(refused)
  expect(await service.pause(user, id)).toEqual(refused)
  expect(await service.resume(user, id)).toEqual(refused)
  expect(await service.cancel(user, id)).toEqual(refused)
  expect(await service.delete(user, id)).toEqual(refused)
})

eachStore('session-created alarm posts alarm_created_by_session without notify', async (env) => {
  const { r, service, session } = await setup(env)
  const alarm = ok(await service.create({ kind: 'session', conversationId: session }, { ...conversationAlarm(session), title: 'nightly' }))
  const messages = await r.control_()
  const message = messages.find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'alarm_created_by_session'))
  expect(message?.notify).toBe(false)
  expect(message?.blocks[0]).toMatchObject({ type: 'notice', code: 'alarm_created_by_session', params: { title: 'nightly' } })
  expect(alarm.title).toBe('nightly')
  await service.create(user, conversationAlarm(session))
  expect((await r.notices()).filter((n) => n.code === 'alarm_created_by_session').length).toBe(1)
})

eachStore('title defaults to titleChars characters of the prompt', async (env) => {
  const { service, session, config } = await setup(env, { titleChars: 10 })
  expect(config.titleChars).toBe(10)
  const alarm = ok(await service.create(user, conversationAlarm(session, '  0123456789abcdef  ')))
  expect(alarm.title).toBe('0123456789')
})

eachStore('summary shows the cron string or once with the local next run', async (env) => {
  const { service, session } = await setup(env)
  const cron = ok(await service.create(user, { when: { cron: '0 9 * * *' }, prompt: 'x', target: { kind: 'conversation', conversationId: session } }))
  expect(service.summary(cron)).toMatchObject({ id: cron.id, recurrence: '0 9 * * *', state: 'active', nextRunAt: cron.nextRunAt, timezone: 'UTC' })
  expect(service.summary(cron).nextRunLocal).toMatch(/^\d{4}-\d{2}-\d{2} 09:00 UTC$/)
  const single = ok(await service.create(user, conversationAlarm(session)))
  expect(service.summary(single).recurrence).toBe('once')
})

eachStore('a title over the entry limit is refused', async (env) => {
  const { r, service, session } = await setup(env)
  const refused = await service.create(user, { ...conversationAlarm(session), title: 'x'.repeat(ALARM_TITLE_MAX + 1) })
  expect(refused).toEqual({ ok: false, code: 'alarm_bad_command' })
  expect(await r.store.alarms.list()).toEqual([])
})

eachStore('a blank title or a blank prompt is refused', async (env) => {
  const { service, session } = await setup(env)
  expect(await service.create(user, { ...conversationAlarm(session), title: '   ' })).toEqual({ ok: false, code: 'alarm_bad_command' })
  expect(await service.create(user, conversationAlarm(session, '   '))).toEqual({ ok: false, code: 'alarm_bad_command' })
})

eachStore('a prompt over the limit is refused', async (env) => {
  const { service, session } = await setup(env)
  expect(await service.create(user, conversationAlarm(session, 'x'.repeat(ALARM_PROMPT_MAX + 1)))).toEqual({ ok: false, code: 'alarm_bad_command' })
})

eachStore('a title is trimmed and a longest title still parses as a dashboard entry', async (env) => {
  const { r, service, session } = await setup(env)
  const trimmed = ok(await service.create(user, { ...conversationAlarm(session, 'p1'), title: '  build  ' }))
  expect(trimmed.title).toBe('build')
  const longest = ok(await service.create(user, { ...conversationAlarm(session, 'p2'), title: 'y'.repeat(ALARM_TITLE_MAX) }))
  expect(longest.title).toHaveLength(ALARM_TITLE_MAX)
  const entries = await alarmEntries(r.store, r.machines, () => true)
  expect(entries).toHaveLength(2)
  for (const entry of entries) expect(alarmEntrySchema.safeParse(entry).success).toBe(true)
})

eachStore('an entry carries the conversation that created the alarm, else the one it targets', async (env) => {
  const { r, service, session } = await setup(env)
  const byUser = ok(await service.create(user, { ...conversationAlarm(session, 'p1'), title: 'by user' }))
  const bySession = ok(await service.create({ kind: 'session', conversationId: session }, { when: once, prompt: 'p2', target: { kind: 'self' } }))
  const entries = await alarmEntries(r.store, r.machines, () => true)
  expect(entries.find((entry) => entry.id === byUser.id)?.conversationId).toBe(session)
  expect(entries.find((entry) => entry.id === bySession.id)?.conversationId).toBe(session)
  for (const entry of entries) expect(alarmEntrySchema.safeParse(entry).success).toBe(true)
})

eachStore('two creates at once cannot both pass a cap of one', async (env) => {
  const { r, service, session } = await setup(env, { maxActive: 1, maxActivePerSession: 1 })
  const results = await Promise.all([service.create(user, conversationAlarm(session, 'p1')), service.create(user, conversationAlarm(session, 'p2'))])
  expect(results.filter((x) => 'code' in x).map((x) => ('code' in x ? x.code : ''))).toEqual(['alarm_limit_reached'])
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('a done one-shot whose run is still queued can be cancelled', async (env) => {
  const { r, service, session } = await setup(env)
  const alarm = ok(await service.create(user, conversationAlarm(session)))
  await r.store.alarms.claim({
    alarmId: alarm.id,
    due: due(alarm),
    next: undefined,
    status: 'done',
    now: env.clock.now(),
    run: { id: newUlid(env.clock.now()), scheduledFor: due(alarm), late: false, skipped: 0, state: 'waiting' },
  })
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('done')
  const cancelled = ok(await service.cancel(user, alarm.id))
  expect(cancelled.status).toBe('cancelled')
  expect((await r.store.alarms.runs(alarm.id)).map((x) => x.state)).toEqual(['superseded'])
})

eachStore('cancelling a done one-shot with nothing queued changes nothing', async (env) => {
  const { r, service, session } = await setup(env)
  const alarm = ok(await service.create(user, conversationAlarm(session)))
  await r.store.alarms.setStatus(alarm.id, 'done', undefined, env.clock.now())
  expect(ok(await service.cancel(user, alarm.id)).status).toBe('done')
})
