import { expect, test } from 'bun:test'
import { t } from '@scherff/sdk'
import type { AlarmOp, AlarmReply } from '@scherff/protocol'
import { live } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { alarmOf, alarmRig, attached, toConversation } from './support'
import type { AlarmRig } from './support'

async function ready(env: Parameters<typeof alarmRig>[0]) {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  await attached(r)
  return { r, conversationId: r.conversation('t1@mac') }
}

const replies = (r: AlarmRig): AlarmReply[] => (r.agents.mac?.received ?? []).filter((m): m is AlarmReply => (m as { type: string }).type === 'alarmReply')

async function ask(r: AlarmRig, requestId: string, op: AlarmOp): Promise<AlarmReply> {
  r.agents.mac?.send({ type: 'alarmRequest', requestId, tag: 't1', op } as never)
  await until(() => replies(r).some((m) => m.requestId === requestId))
  const reply = replies(r).find((m) => m.requestId === requestId)
  if (reply === undefined) throw new Error('no reply')
  return reply
}

const say = (r: AlarmRig, conversationId: string, text: string, origin = 'web') =>
  r.input.intents.userMessage({ type: 'userMessage', conversationId, text }, origin)

const create = (extra: Partial<Extract<AlarmOp, { kind: 'create' }>> = {}): AlarmOp => ({
  kind: 'create',
  when: { cron: '0 9 * * *', timezone: 'UTC' },
  prompt: 'raise the price',
  ...extra,
})

eachStore('an MCP retry with a new request id is refused alarm_duplicate with the first alarm id', async (env) => {
  const { r } = await ready(env)
  const first = await ask(r, 'a1', create())
  const second = await ask(r, 'a2', create())
  const [alarm] = await r.store.alarms.list()
  expect(first.ok).toBe(true)
  expect(second).toMatchObject({ ok: false, error: { code: 'alarm_duplicate', params: { id: alarm?.id } } })
  if (!second.ok) expect(second.error.detail).toContain(alarm?.id ?? 'missing')
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('an MCP retry of a relative time a few seconds later is a duplicate', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', create({ when: { in: '30m' } }))
  r.clock.advance(20_000)
  const second = await ask(r, 'a2', create({ when: { in: '30m' } }))
  expect(second).toMatchObject({ ok: false, error: { code: 'alarm_duplicate' } })
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('a different time, prompt or target is not a duplicate', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', create())
  expect((await ask(r, 'a2', create({ when: { cron: '0 10 * * *', timezone: 'UTC' } }))).ok).toBe(true)
  expect((await ask(r, 'a3', create({ prompt: 'lower the price' }))).ok).toBe(true)
  expect((await ask(r, 'a4', create({ target: { kind: 'new', cwd: '/w/x', machineId: 'mac' } }))).ok).toBe(true)
  expect(await r.store.alarms.list()).toHaveLength(4)
})

eachStore('concurrent identical creates with different request ids leave one alarm', async (env) => {
  const { r } = await ready(env)
  const all = await Promise.all(['b1', 'b2', 'b3', 'b4', 'b5'].map((id) => ask(r, id, create())))
  expect(all.filter((m) => m.ok)).toHaveLength(1)
  expect(all.filter((m) => !m.ok && m.error.code === 'alarm_duplicate')).toHaveLength(4)
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('a paused alarm still blocks its twin and a cancelled one does not', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', create())
  const [alarm] = await r.store.alarms.list()
  if (alarm === undefined) throw new Error('no alarm')
  await r.alarms.service.pause({ kind: 'user', via: 'web' }, alarm.id)
  expect(await ask(r, 'a2', create())).toMatchObject({ ok: false, error: { code: 'alarm_duplicate_paused', params: { id: alarm.id } } })
  await r.alarms.service.cancel({ kind: 'user', via: 'web' }, alarm.id)
  expect((await ask(r, 'a3', create())).ok).toBe(true)
})

eachStore('the same /alarm typed twice creates one alarm and the second reply is alarm_duplicate', async (env) => {
  const { r, conversationId } = await ready(env)
  await say(r, conversationId, '/alarm in 30m check the build')
  await say(r, conversationId, '/alarm in 30m check the build')
  expect(await r.store.alarms.list()).toHaveLength(1)
  const [alarm] = await r.store.alarms.list()
  const last = (await r.all('t1@mac')).at(-1)
  expect(last?.blocks).toEqual([{ type: 'notice', code: 'alarm_duplicate', params: { id: alarm?.id ?? '', title: 'check the build' } }])
})

test('the paused refusal says the existing alarm is paused in both languages', () => {
  const params = { id: '01ABC', title: 'raise the price' }
  expect(t('en', 'alarm_duplicate_paused', params)).toContain('paused')
  expect(t('en', 'alarm_duplicate_paused', params)).toContain('01ABC')
  expect(t('tr', 'alarm_duplicate_paused', params)).toContain('duraklatılmış')
  expect(t('tr', 'alarm_duplicate_paused', params)).toContain('raise the price')
})

test('the Turkish refusal reads as one plain sentence pair', () => {
  expect(t('tr', 'alarm_duplicate', { id: '01ABC', title: 'raise the price' })).toBe('Aynı alarm zaten var: "raise the price" (01ABC). Yeni alarm kurulmadı.')
})

test('the refusal has English and Turkish text with the id and the title', () => {
  const params = { id: '01ABC', title: 'raise the price' }
  expect(t('en', 'alarm_duplicate', params)).toContain('01ABC')
  expect(t('en', 'alarm_duplicate', params)).toContain('raise the price')
  expect(t('tr', 'alarm_duplicate', params)).toContain('01ABC')
  expect(t('tr', 'alarm_duplicate', params)).not.toBe(t('en', 'alarm_duplicate', params))
})

eachStore('a /alarm retried by the phone seconds later creates one alarm', async (env) => {
  const { r, conversationId } = await ready(env)
  await say(r, conversationId, '/alarm in 30m check the build')
  r.clock.advance(15_000)
  await say(r, conversationId, '/alarm in 30m check the build')
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('a recurring /alarm sent twice creates one alarm and an edited one creates another', async (env) => {
  const { r, conversationId } = await ready(env)
  await say(r, conversationId, '/alarm every hour poll')
  await say(r, conversationId, '/alarm every hour poll')
  expect(await r.store.alarms.list()).toHaveLength(1)
  await say(r, conversationId, '/alarm every hour poll prices')
  expect(await r.store.alarms.list()).toHaveLength(2)
})

eachStore('a create from a session that continued the creator is refused alarm_duplicate', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1'), live('t2')] })
  await attached(r)
  await r.store.conversations.update(r.conversation('t2@mac'), { rolledFrom: r.conversation('t1@mac') })
  const op = { kind: 'create', when: { in: '30m' }, prompt: 'raise the price' } satisfies AlarmOp
  const ask2 = async (requestId: string, tag: string) => {
    r.agents.mac?.send({ type: 'alarmRequest', requestId, tag, op } as never)
    await until(() => replies(r).some((m) => m.requestId === requestId))
    return replies(r).find((m) => m.requestId === requestId)
  }
  expect((await ask2('a1', 't1'))?.ok).toBe(true)
  expect(await ask2('a2', 't2')).toMatchObject({ ok: false, error: { code: 'alarm_duplicate' } })
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('the database key refuses the same alarm created for a continued session', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1'), live('t2')] })
  await attached(r)
  await r.store.conversations.update(r.conversation('t2@mac'), { rolledFrom: r.conversation('t1@mac') })
  await r.store.alarms.insert(alarmOf(r, toConversation(r.conversation('t1@mac'))))
  const second = await r.store.alarms.insert(alarmOf(r, toConversation(r.conversation('t2@mac')))).then(
    () => 'inserted',
    () => 'refused',
  )
  expect(second).toBe('refused')
})

eachStore('a relative time retried nine minutes later is a duplicate and one retried twelve minutes later is a new alarm', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', create({ when: { in: '30m' } }))
  r.clock.advance(9 * 60_000)
  expect(await ask(r, 'a2', create({ when: { in: '30m' } }))).toMatchObject({ ok: false, error: { code: 'alarm_duplicate' } })
  r.clock.advance(12 * 60_000)
  expect((await ask(r, 'a3', create({ when: { in: '30m' } }))).ok).toBe(true)
  expect(await r.store.alarms.list()).toHaveLength(2)
})

const cronAt = (cron: string, timezone = 'UTC') => create({ when: { cron, timezone } })

eachStore('the same cron written with extra spaces, leading zeros or day names is a duplicate', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', cronAt('0 9 * * 1-5'))
  for (const [i, cron] of ['0  9 * * 1-5', '0 09 * * 1-5', '0 9 * * MON-FRI', ' 0 9 * * mon-fri '].entries()) {
    expect(await ask(r, `b${String(i)}`, cronAt(cron))).toMatchObject({ ok: false, error: { code: 'alarm_duplicate' } })
  }
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('a different cron is still a separate alarm', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', cronAt('0 9 * * 1-5'))
  expect((await ask(r, 'a2', cronAt('0 9 * * 1-4'))).ok).toBe(true)
  expect((await ask(r, 'a3', cronAt('0 9 * * 1-5', 'Europe/Istanbul'))).ok).toBe(true)
  expect(await r.store.alarms.list()).toHaveLength(3)
})

eachStore('a prompt with other outer or inner whitespace is a duplicate and the stored prompt stays as written', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', create({ prompt: 'raise  the price\n' }))
  for (const [i, prompt] of ['raise the price ', '  raise the\tprice', 'raise the\r\nprice'].entries()) {
    expect(await ask(r, `b${String(i)}`, create({ prompt }))).toMatchObject({ ok: false, error: { code: 'alarm_duplicate' } })
  }
  const [alarm] = await r.store.alarms.list()
  expect(alarm?.prompt).toBe('raise  the price\n')
  expect((await ask(r, 'c1', create({ prompt: 'raise the prices' }))).ok).toBe(true)
})

eachStore('zone aliases of one place are a duplicate', async (env) => {
  const { r } = await ready(env)
  await ask(r, 'a1', cronAt('0 9 * * *', 'Europe/Istanbul'))
  expect(await ask(r, 'a2', cronAt('0 9 * * *', 'Asia/Istanbul'))).toMatchObject({ ok: false, error: { code: 'alarm_duplicate' } })
  expect(await r.store.alarms.list()).toHaveLength(1)
})

eachStore('the database key treats the normalised twin as the same alarm', async (env) => {
  const { r, conversationId } = await ready(env)
  const base = alarmOf(r, {
    ...toConversation(conversationId),
    prompt: 'raise the price',
    schedule: { kind: 'cron', cron: '0 9 * * 1-5', timezone: 'Europe/Istanbul' },
  })
  await r.store.alarms.insert(base)
  const twin = alarmOf(r, {
    ...toConversation(conversationId),
    prompt: ' raise  the price',
    schedule: { kind: 'cron', cron: '0 09 * * MON-FRI', timezone: 'Asia/Istanbul' },
  })
  const outcome = await r.store.alarms.insert(twin).then(
    () => 'inserted',
    () => 'refused',
  )
  expect(outcome).toBe('refused')
})
