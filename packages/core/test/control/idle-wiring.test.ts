import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { manualClock } from '../input/support'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { alarmOf, alarmRig } from '../alarms/support'
import { controlRig, live } from './support'
import type { ControlRig } from './support'

const MIN = 60_000
const idle = { closeMinutes: 720, warnMinutes: 10 }

const setup = async (env: Parameters<typeof controlRig>[0], autostart = false) => {
  const clock = manualClock(Date.parse('2026-12-07T10:00:00Z'))
  const r = await controlRig(env, { clock, config: { idle } })
  if (!autostart) r.control.reaper?.stop()
  await r.up('mac', { sessions: [live('t1', { lastSeen: clock.now() - 715 * MIN, pane: '%9' })] })
  return { r, clock }
}

const warning = async (r: ControlRig) => (await r.all('t1@mac')).find((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'idle_warning'))

eachStore('an idle detached session is warned in its conversation with keep open and close buttons', async (env) => {
  const { r } = await setup(env)
  await r.control.reaper?.sweep()
  const message = await warning(r)
  expect(message?.blocks).toEqual([{ type: 'notice', code: 'idle_warning', params: { minutes: 10 } }])
  expect(message?.notify).toBe(false)
  const conversationId = r.conversation('t1@mac')
  expect(message?.actions.flat().map((b) => [b.action, b.label])).toEqual([
    [{ type: 'session.keepOpen', conversationId }, { code: 'button_keep_open' }],
    [{ type: 'session.close', conversationId, confirm: false }, { code: 'button_stop' }],
  ])
  expect(r.commands('mac', 'isDetached')).toEqual([{ name: 'isDetached', args: { tag: 't1' } }])
})

eachStore('after the warn minutes the session is closed on its machine and the buttons go', async (env) => {
  const { r, clock } = await setup(env)
  await r.control.reaper?.sweep()
  clock.advance(10 * MIN)
  await r.control.reaper?.sweep()
  expect(r.commands('mac', 'stopIfDetached')).toEqual([{ name: 'stopIfDetached', args: { tag: 't1' } }])
  expect((await warning(r))?.actions).toEqual([])
  expect((await r.all('t1@mac')).flatMap((m) => m.blocks)).toContainEqual({ type: 'notice', code: 'idle_closed' })
})

eachStore('the conversation of an idle closed session is marked closed', async (env) => {
  const { r, clock } = await setup(env)
  await r.control.reaper?.sweep()
  expect((await r.store.conversations.get(r.conversation('t1@mac')))?.status).toBe('open')
  clock.advance(10 * MIN)
  await r.control.reaper?.sweep()
  expect((await r.store.conversations.get(r.conversation('t1@mac')))?.status).toBe('closed')
})

eachStore('keep open stores the choice, replaces the warning and stops the closing', async (env) => {
  const { r, clock } = await setup(env)
  await r.control.reaper?.sweep()
  const keep = (await warning(r))?.actions[0]?.[0]?.action
  if (keep === undefined) throw new Error('no keep open button')
  expect(await r.act(keep)).toEqual({ ok: true })
  const message = await warning(r)
  expect(message).toBeUndefined()
  const kept = (await r.all('t1@mac')).filter((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'kept_open'))
  expect(kept).toHaveLength(1)
  expect(kept[0]?.actions).toEqual([])
  clock.advance(30 * MIN)
  await r.control.reaper?.sweep()
  expect(r.commands('mac', 'stopIfDetached')).toEqual([])
})

eachStore('the close button of the warning goes through the shared close action', async (env) => {
  const { r } = await setup(env)
  await r.control.reaper?.sweep()
  const close = (await warning(r))?.actions[1]?.[0]?.action
  if (close === undefined) throw new Error('no close button')
  await r.act(close)
  const yes = (await r.all('t1@mac')).flatMap((m) => m.actions.flat()).find((b) => b.action.type === 'session.close' && b.action.confirm)
  if (yes === undefined) throw new Error('no confirm button')
  expect(await r.act(yes.action)).toEqual({ ok: true })
  expect(r.commands('mac', 'close')).toEqual([{ name: 'close', args: { tag: 't1', pane: '%9' } }])
})

eachStore('the sweep runs every 60 000 ms on the clock and stops with the control', async (env) => {
  const { r, clock } = await setup(env, true)
  clock.advance(60_000)
  await until(async () => (await warning(r)) !== undefined)
  await until(() => {
    clock.advance(60_000)
    return r.commands('mac', 'stopIfDetached').length >= 1
  })
  r.control.stop()
  let seen = -1
  await until(() => {
    const now = r.commands('mac').length
    const same = now === seen
    seen = now
    return same
  })
  clock.advance(180_000)
  await r.control.settled()
  let after = -1
  await until(() => {
    const now = r.commands('mac').length
    const same = now === after
    after = now
    return same
  })
  expect(after).toBe(seen)
})

eachStore('sessions on an offline machine are skipped and without an idle config there is no reaper', async (env) => {
  const { r, clock } = await setup(env)
  await r.down('mac')
  await r.control.reaper?.sweep()
  expect(r.commands('mac', 'isDetached')).toEqual([])
  expect(clock.now()).toBeGreaterThan(0)
  const plain = await controlRig(env)
  expect(plain.control.reaper).toBeUndefined()
})

eachStore('an idle session of a provider without a terminal is closed by idle time alone through the close command', async (env) => {
  const clock = manualClock(Date.parse('2026-12-07T10:00:00Z'))
  const r = await controlRig(env, { clock, config: { idle } })
  r.control.reaper?.stop()
  const gemini = { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, terminal: false, accounts: false } }
  await r.up('mac', { providers: [CLAUDE_PROVIDER, gemini], sessions: [live('g1', { provider: 'gemini', lastSeen: clock.now() - 715 * MIN })] })
  await r.control.reaper?.sweep()
  clock.advance(10 * MIN)
  await r.control.reaper?.sweep()
  expect(r.commands('mac', 'isDetached')).toEqual([])
  expect(r.commands('mac', 'stopIfDetached')).toEqual([])
  expect(r.commands('mac', 'close')).toEqual([{ name: 'close', args: { tag: 'g1' } }])
  expect((await r.all('g1@mac')).flatMap((m) => m.blocks)).toContainEqual({ type: 'notice', code: 'idle_closed' })
})

eachStore('an active alarm keeps its conversation and successors open; a paused one does not', async (env) => {
  const r = await alarmRig(env, { control: { idle } })
  r.control.reaper?.stop()
  await r.up('mac', { sessions: [live('t1', { lastSeen: r.clock.now() - 715 * MIN, pane: '%9' })] })
  const conversationId = r.conversation('t1@mac')
  const alarm = alarmOf(r, { target: { kind: 'conversation', conversationId }, schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' } })
  await r.store.alarms.insert(alarm)
  await r.control.reaper?.sweep()
  expect(await warning(r)).toBeUndefined()
  await r.alarms.service.pause({ kind: 'user', via: 'test' }, alarm.id)
  await r.control.reaper?.sweep()
  expect(await warning(r)).toBeDefined()
})
