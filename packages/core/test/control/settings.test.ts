import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { controlRig, live } from './support'

eachStore('the mode, the mirror level and the sync switch are stored and survive a reopened store', async (env) => {
  const r = await controlRig(env, { config: { syncTimeoutSeconds: 20 } })
  expect(await r.act({ type: 'settings.mode', mode: 'away' })).toEqual({ ok: true })
  expect(await r.act({ type: 'settings.mirror', level: 'full' })).toEqual({ ok: true })
  expect(await r.act({ type: 'settings.sync', on: false })).toEqual({ ok: true })
  const again = await env.open()
  expect(await again.settings.mode()).toBe('away')
  expect(await again.settings.mirror()).toBe('full')
  expect(await again.settings.syncOn()).toBe(false)
})

eachStore('a setting change reaches the dashboard', async (env) => {
  const r = await controlRig(env)
  await r.act({ type: 'settings.mode', mode: 'away' })
  await until(async () => (await r.dashboards()).at(-1)?.state.mode === 'away')
  await r.act({ type: 'settings.mirror', level: 'text' })
  await until(async () => (await r.dashboards()).at(-1)?.state.mirror === 'text')
})

eachStore('the sync switch needs syncTimeoutSeconds', async (env) => {
  const r = await controlRig(env)
  expect(await r.act({ type: 'settings.sync', on: false })).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.store.settings.syncOn()).toBe(true)
})

eachStore('keeping a session open is stored per conversation and says so', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1'), live('t2')] })
  const conversationId = r.conversation('t1@mac')
  expect(await r.act({ type: 'session.keepOpen', conversationId })).toEqual({ ok: true })
  expect(await r.store.settings.isKeptOpen(conversationId)).toBe(true)
  expect(await r.store.settings.isKeptOpen(r.conversation('t2@mac'))).toBe(false)
  expect((await r.all('t1@mac')).flatMap((m) => m.blocks)).toContainEqual({ type: 'notice', code: 'kept_open' })
  const again = await env.open()
  expect(await again.settings.isKeptOpen(conversationId)).toBe(true)
})

eachStore('keeping an unknown or non session conversation open is stale', async (env) => {
  const r = await controlRig(env)
  expect(await r.act({ type: 'session.keepOpen', conversationId: '01HZZZZZZZZZZZZZZZZZZZZZZZ' })).toEqual({ ok: false, code: 'action_stale' })
  const control = await r.control.chat.conversationId()
  expect(await r.act({ type: 'session.keepOpen', conversationId: control })).toEqual({ ok: false, code: 'action_stale' })
})
