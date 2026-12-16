import { expect } from 'bun:test'
import { t } from '@scherff/sdk'
import type { Message, Ulid } from '@scherff/sdk'
import { live } from '../control/support'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, fire } from './support'
import type { AlarmRig } from './support'

async function session(env: Parameters<typeof alarmRig>[0], options: Parameters<typeof alarmRig>[1] = {}) {
  const r = await alarmRig(env, options)
  await r.up('mac', { sessions: [live('t1')] })
  return { r, conversationId: r.conversation('t1@mac') }
}

const say = (r: AlarmRig, conversationId: Ulid, text: string, origin = 'web') =>
  r.input.intents.userMessage({ type: 'userMessage', conversationId, text }, origin)

const systemBlocks = (messages: Message[]) => messages.filter((m) => m.author.kind === 'system').flatMap((m) => m.blocks)

eachStore('/alarm in 30m from a session conversation creates a conversation alarm and replies alarm_created', async (env) => {
  const { r, conversationId } = await session(env)
  expect(await say(r, conversationId, '/alarm in 30m check the build')).toMatchObject({ ok: true })
  const [alarm] = await r.store.alarms.list()
  expect(alarm).toMatchObject({ title: 'check the build', prompt: 'check the build', target: { kind: 'conversation', conversationId }, notifyOnFire: true })
  expect(alarm?.createdBy).toEqual({ kind: 'user' })
  if (alarm === undefined) throw new Error('no alarm')
  const summary = r.alarms.service.summary(alarm)
  const reply = (await r.all('t1@mac')).at(-1)
  expect(reply?.author).toEqual({ kind: 'system' })
  expect(reply?.notify).toBe(false)
  expect(reply?.blocks).toEqual([
    { type: 'notice', code: 'alarm_created', params: { title: 'check the build', recurrence: 'once', next: summary.nextRunLocal ?? '' } },
  ])
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('--quiet and --title are honoured', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm in 1h --quiet --title "Nightly" run it')
  const [alarm] = await r.store.alarms.list()
  expect(alarm).toMatchObject({ title: 'Nightly', prompt: 'run it', notifyOnFire: false })
})

eachStore('--new from a session targets a new session on the same machine', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm in 1h --new demo build it')
  const [alarm] = await r.store.alarms.list()
  expect(alarm?.target).toMatchObject({ kind: 'session', machineId: 'mac', cwd: '/w/demo' })
})

eachStore('origin alarm:<id> bypasses the command hook', async (env) => {
  const { r, conversationId } = await session(env)
  const alarm = alarmOf(r, { target: { kind: 'conversation', conversationId }, prompt: '/alarm list' })
  await fire(r, alarm)
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
  expect(await say(r, conversationId, '/alarm list', `alarm:${alarm.id}`)).toMatchObject({ ok: true })
  expect(systemBlocks(await r.all('t1@mac')).filter((b) => b.type === 'table' || (b.type === 'notice' && b.code === 'alarm_list_empty'))).toEqual([])
})

eachStore('control /alarm without --new refuses alarm_target_required as a system message', async (env) => {
  const r = await alarmRig(env)
  const control = await r.control.chat.conversationId()
  expect(await say(r, control, '/alarm in 30m hello')).toMatchObject({ ok: true, consumed: true })
  expect(await r.store.alarms.list()).toEqual([])
  const last = (await r.control_()).at(-1)
  expect(last?.author).toEqual({ kind: 'system' })
  expect(last?.blocks).toEqual([{ type: 'notice', code: 'alarm_target_required' }])
})

eachStore('control /alarm --new --machine creates a new-session alarm', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac')
  const control = await r.control.chat.conversationId()
  await say(r, control, '/alarm in 30m --new demo --machine mac hello')
  const [alarm] = await r.store.alarms.list()
  expect(alarm?.target).toMatchObject({ kind: 'session', machineId: 'mac', cwd: '/w/demo' })
})

eachStore('a bad command replies with its refusal block', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm sometime soon')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_bad_command' }])
})

eachStore('list replies with a localized table', async (env) => {
  const { r, conversationId } = await session(env, { locale: 'tr' })
  await say(r, conversationId, '/alarm in 30m first')
  await say(r, conversationId, '/alarm daily 09:00 second')
  await say(r, conversationId, '/alarm list')
  const table = systemBlocks(await r.all('t1@mac')).find((b) => b.type === 'table')
  if (table?.type !== 'table') throw new Error('no table')
  expect(table.header).toEqual(
    ['alarm_col_number', 'alarm_col_title', 'alarm_col_recurrence', 'alarm_col_next', 'alarm_col_state'].map((k) => t('tr', k as never)),
  )
  const alarms = await r.store.alarms.list()
  expect(table.rows).toHaveLength(2)
  for (const [i, row] of table.rows.entries()) {
    const alarm = alarms.find((a) => a.title === row[1])
    if (alarm === undefined) throw new Error('row without alarm')
    const summary = r.alarms.service.summary(alarm)
    expect(row).toEqual([String(i + 1), alarm.title, summary.recurrence, summary.nextRunLocal ?? '', t('tr', 'alarm_state_active')])
  }
})

eachStore('list marks an archived alarm in the state column', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm in 30m first')
  const [alarm] = await r.store.alarms.list()
  await r.store.alarms.setArchived(alarm?.id ?? '', r.clock.now(), r.clock.now())
  await say(r, conversationId, '/alarm list')
  const table = systemBlocks(await r.all('t1@mac')).find((b) => b.type === 'table')
  if (table?.type !== 'table') throw new Error('no table')
  expect(table.rows.map((row) => row[4])).toEqual([`${t('en', 'alarm_state_active')}, ${t('en', 'alarm_state_archived')}`])
})

eachStore('an empty list replies alarm_list_empty', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm list')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_list_empty' }])
})

eachStore('cancel 1 after list cancels the first row', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm in 30m first')
  await say(r, conversationId, '/alarm in 40m second')
  await say(r, conversationId, '/alarm list')
  const table = systemBlocks(await r.all('t1@mac')).find((b) => b.type === 'table')
  if (table?.type !== 'table') throw new Error('no table')
  const first = table.rows[0]?.[1]
  await say(r, conversationId, '/alarm cancel 1')
  const alarms = await r.store.alarms.list()
  expect(alarms.find((a) => a.title === first)?.status).toBe('cancelled')
  expect(alarms.filter((a) => a.status === 'active')).toHaveLength(1)
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_cancelled', params: { title: first ?? '' } }])
})

eachStore('pause and resume by number and by id prefix', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm every hour poll')
  await say(r, conversationId, '/alarm list')
  const [alarm] = await r.store.alarms.list()
  if (alarm === undefined) throw new Error('no alarm')
  await say(r, conversationId, '/alarm pause 1')
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('paused')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_paused', params: { title: 'poll' } }])
  await say(r, conversationId, `/alarm resume ${alarm.id.slice(0, 12)}`)
  expect((await r.store.alarms.get(alarm.id))?.status).toBe('active')
  const resumed = (await r.all('t1@mac')).at(-1)?.blocks[0]
  expect(resumed).toMatchObject({ type: 'notice', code: 'alarm_resumed', params: { title: 'poll' } })
})

eachStore('cancel 3 with two rows refuses alarm_stale_number', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm in 30m first')
  await say(r, conversationId, '/alarm in 40m second')
  await say(r, conversationId, '/alarm list')
  await say(r, conversationId, '/alarm cancel 3')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_stale_number' }])
  expect((await r.store.alarms.list()).every((a) => a.status === 'active')).toBe(true)
})

eachStore('a number without a list, or pointing at a deleted alarm, refuses alarm_stale_number', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm in 30m first')
  await say(r, conversationId, '/alarm cancel 1')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_stale_number' }])
  await say(r, conversationId, '/alarm list')
  const [alarm] = await r.store.alarms.list()
  if (alarm === undefined) throw new Error('no alarm')
  await r.store.alarms.remove(alarm.id)
  await say(r, conversationId, '/alarm cancel 1')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_stale_number' }])
})

eachStore('/alarm@bot list works', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, '/alarm@scherff_bot list')
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'alarm_list_empty' }])
})

eachStore('plain text is not treated as a command', async (env) => {
  const { r, conversationId } = await session(env)
  await say(r, conversationId, 'alarm list')
  expect(r.commands('mac', 'inbound')).toHaveLength(1)
})
