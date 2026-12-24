import { expect } from 'bun:test'
import { until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { defaults, inputRig, manualClock } from './support'
import type { InputRig } from './support'
import type { StoreEnv } from '../support/stores'

const GRACE_MS = 60_000

const rig = async (env: StoreEnv) => {
  const clock = manualClock()
  const r = await inputRig(env, { grace: { clock, graceMs: GRACE_MS } })
  return { r, clock }
}

const drop = async (r: InputRig) => {
  r.agents.mac?.conn.close(1006, 'lost')
  await until(() => !r.links.isOnline('mac'))
}

const noticeCodes = async (r: InputRig, key: string) => (await r.all(key)).flatMap((m) => m.blocks.flatMap((b) => (b.type === 'notice' ? [b.code] : [])))

const deliveryOf = async (r: InputRig, key: string, text: string) =>
  (await r.all(key)).find((m) => m.blocks.some((b) => b.type === 'markdown' && b.text === text))?.delivery

eachStore('a message sent to an idle session during the grace is held and delivered when the machine returns', async (env) => {
  const { r } = await rig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await drop(r)
  expect(await r.send('t1@mac', 'while away')).toMatchObject({ ok: true })
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(await deliveryOf(r, 't1@mac', 'while away')).toBe('stored')
  expect(await noticeCodes(r, 't1@mac')).toContain('ask_queued')
  r.connect('mac', [snap('t1', { sessionId: SID_A })], {}, defaults)
  await until(() => r.commands('mac', 'inbound').length === 1)
  expect(r.commands('mac', 'inbound')[0]?.args).toMatchObject({ tag: 't1', text: 'while away' })
  await until(async () => (await deliveryOf(r, 't1@mac', 'while away')) === 'delivered')
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('held_sent'))
})

eachStore('a held message is not sent on return while the session is busy and goes out after its turn', async (env) => {
  const { r } = await rig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await drop(r)
  await r.send('t1@mac', 'later')
  r.connect('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })], {}, defaults)
  await until(() => r.links.isOnline('mac'))
  await r.flow.settled()
  expect(r.commands('mac', 'inbound')).toEqual([])
  await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, status: 'idle' }))
  await r.flow.settled()
  await until(() => r.commands('mac', 'inbound').length === 1)
})

eachStore('when the grace expires each session gets one offline notice and the held message waits for the machine', async (env) => {
  const { r, clock } = await rig(env)
  r.connect('mac', [snap('t1', { sessionId: SID_A }), snap('t2', { sessionId: SID_B })], { favorites: [{ label: 'demo', path: '/w/demo' }] }, defaults)
  await until(() => ['t1@mac', 't2@mac'].every((k) => r.directory.get(k)?.conversationId !== undefined))
  r.connect('srv', [], { favorites: [{ label: 'demo', path: '/srv/demo' }] })
  await drop(r)
  await r.send('t1@mac', 'kept')
  clock.advance(GRACE_MS - 1)
  await r.flow.settled()
  expect(r.directory.sessionsOf('mac').every((s) => s.connected)).toBe(true)
  expect(await noticeCodes(r, 't2@mac')).toEqual([])
  clock.advance(1)
  await until(async () => (await noticeCodes(r, 't2@mac')).includes('machine_offline'))
  await r.flow.settled()
  clock.advance(GRACE_MS * 2)
  await r.flow.settled()
  for (const key of ['t1@mac', 't2@mac']) {
    expect((await noticeCodes(r, key)).filter((c) => c === 'machine_offline')).toHaveLength(1)
    expect(r.session(key).connected).toBe(false)
  }
  expect(await deliveryOf(r, 't1@mac', 'kept')).toBe('stored')
  expect(await noticeCodes(r, 't1@mac')).not.toContain('held_lost')
  r.connect('mac', [snap('t1', { sessionId: SID_A })], {}, defaults)
  await until(() => r.commands('mac', 'inbound').length === 1)
})

eachStore('held messages of a session that did not come back after the grace are reported lost', async (env) => {
  const { r, clock } = await rig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await drop(r)
  await r.send('t1@mac', 'orphan')
  clock.advance(GRACE_MS)
  await until(() => r.input.held.isKept(r.conversation('t1@mac')))
  await r.flow.settled()
  r.connect('mac', [], {}, defaults)
  await until(async () => (await noticeCodes(r, 't1@mac')).includes('held_lost'))
  expect(r.commands('mac', 'inbound')).toEqual([])
})

eachStore('an agent that restarts within the grace with fewer sessions has the missing ones cleaned up', async (env) => {
  const { r, clock } = await rig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A }), snap('t2', { sessionId: SID_B })])
  await drop(r)
  await r.send('t2@mac', 'never delivered')
  r.connect('mac', [snap('t1', { sessionId: SID_A })], {}, defaults)
  await until(() => !r.session('t2@mac').connected)
  await until(async () => (await noticeCodes(r, 't2@mac')).includes('held_lost'))
  expect(r.session('t1@mac').connected).toBe(true)
  clock.advance(GRACE_MS * 2)
  await r.flow.settled()
  expect((await noticeCodes(r, 't1@mac')).filter((c) => c === 'machine_offline')).toEqual([])
  expect(r.commands('mac', 'inbound')).toEqual([])
})
